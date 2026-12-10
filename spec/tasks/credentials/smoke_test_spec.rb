# frozen_string_literal: true
require 'rails_helper'
require 'rake'

# Every external call is stubbed. The test credentials hold REDACTED placeholders for most API keys; examples that
# need particular values stub the credentials they read.
RSpec.describe 'credentials:smoke_test' do
  before(:all) do
    # The app is already loaded in specs.
    Rake::Task.define_task(:environment)
    unless Rake::Task.task_defined?('credentials:smoke_test')
      load Rails.root.join('lib/tasks/credentials/smoke_test.rake').to_s
    end
  end

  let(:task) { Rake::Task['credentials:smoke_test'] }

  # Returns the JSON objects printed to stdout while the block runs, one per line.
  def capture_json_lines
    original_stdout = $stdout
    $stdout = StringIO.new
    yield
    $stdout.string.lines.map { |line| JSON.parse(line) }
  ensure
    $stdout = original_stdout
  end

  # Returns the task's exit status and printed lines.
  def run_task(*checks)
    status = 0
    lines = capture_json_lines do
      task.execute(Rake::TaskArguments.new([], checks))
    rescue SystemExit => e
      status = e.status
    end
    [status, lines]
  end

  def run_check(check)
    result = nil
    capture_json_lines { result = CredentialsSmokeTest.run_check(check) }
    result
  end

  def stub_credentials(values)
    credentials = Rails.application.credentials
    allow(credentials).to receive(:dig).and_call_original
    values.each { |path, value| allow(credentials).to receive(:dig).with(*path).and_return(value) }
  end

  describe 'the task' do
    let!(:rollbar) { class_double('Rollbar', error: nil).as_stubbed_const }

    before do
      allow(rollbar).to receive(:with_config).with(use_async: false).and_yield
      allow(Rake::Task[:environment]).to receive(:invoke)
      allow(REDIS).to receive(:ping).and_return('PONG')
    end

    it 'checks the credentials file, boots the app, then runs the named checks' do
      status, lines = run_task('redis')

      expect(status).to eq(0)
      expect(lines.pluck('check')).to eq(['credentials', 'redis', nil])
      expect(lines.first).to include('level' => 'INFO', 'event' => 'credentials_smoke_test', 'status' => 'pass')
      expect(lines.last).to include('summary' => { 'pass' => 2 })
      expect(Rake::Task[:environment]).to have_received(:invoke)
    end

    it 'sends placeholder credentials like any other, and carries on after the check fails' do
      codaveri = instance_double(CodaveriAsyncApiService, get: [401, 'message' => 'Invalid API key'])
      allow(CodaveriAsyncApiService).to receive(:new).and_return(codaveri)

      status, lines = run_task('codaveri', 'redis')

      expect(status).to eq(1)
      expect(lines.second).to include('check' => 'codaveri', 'status' => 'fail')
      expect(lines.third).to include('check' => 'redis', 'status' => 'pass')
      expect(lines.last).to include('summary' => { 'pass' => 2, 'fail' => 1 })
      expect(codaveri).to have_received(:get)
    end

    it 'stops before booting the app when there is no key for the credentials file' do
      allow(Rails.application.credentials).to receive(:key).and_return(nil)

      status, lines = run_task('redis')

      expect(status).to eq(1)
      expect(lines.first).to include('level' => 'ERROR', 'check' => 'credentials', 'status' => 'fail',
                                     'message' => /No key for .*set RAILS_MASTER_KEY/)
      expect(lines.last).to include('summary' => { 'fail' => 1 })
      expect(Rake::Task[:environment]).not_to have_received(:invoke)
      expect(REDIS).not_to have_received(:ping)
    end

    it 'logs a failed check, reports it to Rollbar, and exits with status 1' do
      allow(REDIS).to receive(:ping).and_raise(Redis::CommandError, 'WRONGPASS invalid username-password pair')

      status, lines = run_task('redis')

      expect(status).to eq(1)
      expect(lines.second).to include('level' => 'ERROR', 'check' => 'redis', 'status' => 'fail',
                                      'message' => 'Redis::CommandError: WRONGPASS invalid username-password pair')
      expect(rollbar).to have_received(:error).once
      expect(rollbar).to have_received(:error).
        with(an_instance_of(Redis::CommandError), 'Credentials smoke test failed: redis', check: 'redis')
    end

    it 'rejects unknown check names' do
      expect { task.execute(Rake::TaskArguments.new([], %w[redis nope])) }.
        to raise_error(SystemExit).and output(/Unknown checks: nope/).to_stderr
    end
  end

  describe 'database check' do
    it 'connects to the database the app uses' do
      expect(run_check('database').status).to eq(:pass)
    end

    it 'fails when the database rejects the login' do
      allow(ActiveRecord::Base).to receive(:with_connection).
        and_raise(ActiveRecord::ConnectionNotEstablished, 'password authentication failed for user "app"')

      expect(run_check('database')).to have_attributes(status: :fail, message: /password authentication failed/)
    end
  end

  describe 'keycloak check' do
    let(:credentials) { Rails.application.credentials }
    let(:signing_key) { OpenSSL::PKey::RSA.generate(2048) }
    let(:token_issuer) { credentials.dig(:keycloak, :iss) }
    let(:token) do
      JWT.encode({ iss: token_issuer, exp: 5.minutes.from_now.to_i }, signing_key, 'RS256', { kid: 'smoke-test' })
    end
    let(:jwks) { { keys: [JWT::JWK.new(signing_key, kid: 'smoke-test').export] } }

    before do
      allow(Keycloak::Client).to receive(:get_token_by_client_credentials).and_return({ access_token: token }.to_json)
      allow(Keycloak::Admin).to receive(:get_clients).and_return([id: 'frontend-uuid'].to_json)
      allow(Keycloak::Client).to receive(:get_token_introspection).and_return({ active: true }.to_json)
      allow(Net::HTTP).to receive(:start).and_return(instance_double(Net::HTTPOK, value: nil, body: jwks.to_json))
    end

    it 'passes when the backend client gets a token it can use' do
      expect(run_check('keycloak').status).to eq(:pass)
      expect(Keycloak::Client).to have_received(:get_token_by_client_credentials).
        with(credentials.dig(:keycloak, :backend, :client_id), credentials.dig(:keycloak, :backend, :client_secret))
      expect(Keycloak::Admin).to have_received(:get_clients).
        with({ clientId: credentials.dig(:keycloak, :frontend, :client_id) }, token)
    end

    it 'fails when Keycloak rejects the backend client secret' do
      allow(Keycloak::Client).to receive(:get_token_by_client_credentials).and_raise(RestClient::Unauthorized)

      expect(run_check('keycloak')).to have_attributes(status: :fail, message: /Unauthorized/)
    end

    it 'fails when the frontend client is not found' do
      allow(Keycloak::Admin).to receive(:get_clients).and_return('[]')

      expect(run_check('keycloak')).to have_attributes(status: :fail, message: /no frontend client/)
    end

    it 'fails when introspection reports the token as inactive' do
      allow(Keycloak::Client).to receive(:get_token_introspection).and_return({ active: false }.to_json)

      expect(run_check('keycloak')).to have_attributes(status: :fail, message: /inactive/)
    end

    context 'when the token comes from a different issuer' do
      let(:token_issuer) { 'https://elsewhere.example.com/realms/other' }

      it 'fails' do
        expect(run_check('keycloak')).to have_attributes(status: :fail, message: /JWT::InvalidIssuerError/)
      end
    end
  end

  describe 's3 check' do
    let(:s3) { Aws::S3::Client.new(stub_responses: true) }

    before do
      stub_credentials(%i[aws s3_file_bucket access_key_id] => 'AKIAEXAMPLE',
                       %i[aws s3_file_bucket secret_access_key] => 'secret',
                       %i[aws s3_file_bucket bucket] => 'coursemology-files')
      allow(Aws::S3::Client).to receive(:new).and_return(s3)
      allow(s3).to receive(:get_object).and_call_original
    end

    it 'passes when S3 answers that the made-up object does not exist' do
      s3.stub_responses(:get_object, 'NoSuchKey')

      expect(run_check('s3').status).to eq(:pass)
      expect(s3).to have_received(:get_object).
        with(bucket: 'coursemology-files', key: CredentialsSmokeTest::S3_MISSING_KEY)
    end

    it 'fails when S3 rejects the key pair' do
      s3.stub_responses(:get_object, 'InvalidAccessKeyId')

      expect(run_check('s3')).to have_attributes(status: :fail, message: /InvalidAccessKeyId/)
    end

    it 'fails when the key pair may not read the bucket' do
      s3.stub_responses(:get_object, 'AccessDenied')

      expect(run_check('s3')).to have_attributes(status: :fail, message: /AccessDenied/)
    end
  end

  describe 'smtp check' do
    let(:smtp) do
      instance_double(Net::SMTP, 'open_timeout=': nil, 'read_timeout=': nil, start: nil, started?: true, finish: nil)
    end

    before do
      stub_credentials(%i[smtp username] => 'mailer', %i[smtp password] => 'mailer-password')
      allow(ActionMailer::Base).to receive(:smtp_settings).and_return(
        address: 'email-smtp.ap-southeast-1.amazonaws.com', port: 587, domain: 'example.com', user_name: 'mailer',
        password: 'mailer-password', authentication: :plain
      )
      allow(Net::SMTP).to receive(:new).with('email-smtp.ap-southeast-1.amazonaws.com', 587).and_return(smtp)
    end

    it 'logs in with the ActionMailer settings and disconnects' do
      expect(run_check('smtp').status).to eq(:pass)
      expect(smtp).to have_received(:start).
        with(helo: 'example.com', user: 'mailer', secret: 'mailer-password', authtype: :plain)
      expect(smtp).to have_received(:finish)
    end

    it 'fails when the server rejects the login' do
      allow(smtp).to receive(:start).and_raise(Net::SMTPAuthenticationError, '535 Authentication Credentials Invalid')
      allow(smtp).to receive(:started?).and_return(false)

      expect(run_check('smtp')).to have_attributes(status: :fail, message: /535 Authentication Credentials Invalid/)
      expect(smtp).not_to have_received(:finish)
    end

    it 'fails without connecting when the credentials file has no SMTP login' do
      stub_credentials(%i[smtp username] => nil)

      expect(run_check('smtp')).to have_attributes(status: :fail, message: /Missing .*: smtp.username/)
      expect(Net::SMTP).not_to have_received(:new)
    end
  end

  describe 'openai check' do
    let(:models) { instance_double(OpenAI::Models, list: { 'data' => [] }) }

    before do
      stub_credentials(%i[openai api_key] => 'sk-smoke-test')
      allow(OpenAI::Client).to receive(:new).
        with(access_token: 'sk-smoke-test', request_timeout: CredentialsSmokeTest::TIMEOUT_SECONDS).
        and_return(instance_double(OpenAI::Client, models: models))
    end

    it 'lists models with the API key' do
      expect(run_check('openai').status).to eq(:pass)
      expect(models).to have_received(:list)
    end

    it 'fails when OpenAI rejects the API key' do
      allow(models).to receive(:list).and_raise(Faraday::UnauthorizedError, 'the server responded with status 401')

      expect(run_check('openai')).to have_attributes(status: :fail, message: /status 401/)
    end
  end

  describe 'rollbar check' do
    let(:http) { instance_double(Net::HTTP) }
    let(:response) { instance_double(Net::HTTPOK, value: nil) }

    before do
      stub_credentials(%i[rollbar access_token] => 'rollbar-token', %i[rollbar environment] => 'production')
      allow(Net::HTTP).to receive(:start).with('api.rollbar.com', 443, hash_including(use_ssl: true)).and_yield(http)
      allow(http).to receive(:get).
        with('/api/1/environments', { 'X-Rollbar-Access-Token' => 'rollbar-token' }).and_return(response)
    end

    it 'lists the project environments with the access token' do
      expect(run_check('rollbar').status).to eq(:pass)
      expect(http).to have_received(:get)
    end

    it 'fails when Rollbar rejects the access token' do
      allow(response).to receive(:value).and_raise(Net::HTTPClientException.new('401 "Unauthorized"', response))

      expect(run_check('rollbar')).to have_attributes(status: :fail, message: /401/)
    end
  end

  describe 'sister service checks' do
    around do |example|
      mock = Excon.defaults[:mock]
      Excon.defaults[:mock] = true
      example.run
    ensure
      Excon.stubs.clear
      Excon.defaults[:mock] = mock
    end

    describe 'codaveri' do
      before { stub_credentials(%i[codaveri api_key] => 'codaveri-key') }

      def stub_runtimes(status, body)
        Excon.stub({ method: :get, port: 53_896, path: '/runtimes', headers: { 'x-api-key' => 'codaveri-key' } },
                   { status: status, body: body.to_json })
      end

      it 'passes when Codaveri lists its runtimes' do
        stub_runtimes(200, { success: true, message: 'Allowed runtimes', data: { python: ['3.12'] } })

        expect(run_check('codaveri').status).to eq(:pass)
      end

      it 'fails when Codaveri rejects the API key' do
        stub_runtimes(401, { success: false, message: 'Invalid API key' })

        expect(run_check('codaveri')).to have_attributes(status: :fail, message: /answered 401: Invalid API key/)
      end
    end

    describe 'koditsu' do
      before { stub_credentials(%i[koditsu api_key] => 'koditsu-key') }

      def stub_assessment(status)
        path = "/api/assessment/#{CredentialsSmokeTest::KODITSU_MISSING_ASSESSMENT_ID}"
        Excon.stub({ method: :get, port: 53_898, path: path, headers: { 'x-api-key' => 'koditsu-key' } },
                   { status: status, body: '' })
      end

      it 'passes when Koditsu answers that the made-up assessment does not exist' do
        stub_assessment(403)

        expect(run_check('koditsu').status).to eq(:pass)
      end

      it 'passes when Koditsu returns the assessment' do
        stub_assessment(200)

        expect(run_check('koditsu').status).to eq(:pass)
      end

      it 'fails when Koditsu rejects the API key' do
        stub_assessment(401)

        expect(run_check('koditsu')).to have_attributes(status: :fail, message: /answered 401/)
      end
    end
  end

  describe 'ssid check' do
    let(:ssid) { instance_double(SsidAsyncApiService) }

    before do
      stub_credentials(%i[ssid api_key] => 'ssid-key')
      allow(SsidAsyncApiService).to receive(:new).
        with("folders/#{CredentialsSmokeTest::SSID_MISSING_FOLDER_ID}", {}).and_return(ssid)
    end

    it 'passes when SSID answers that the made-up folder does not exist' do
      allow(ssid).to receive(:get).and_return([404, 'message' => 'folder not found'])

      expect(run_check('ssid').status).to eq(:pass)
    end

    it 'fails when SSID rejects the API key' do
      allow(ssid).to receive(:get).and_return([401, 'message' => 'Invalid API token'])

      expect(run_check('ssid')).to have_attributes(status: :fail, message: /answered 401/)
    end

    # SsidAsyncApiService also reports connection errors as 500.
    it 'fails when SSID cannot be reached' do
      allow(ssid).to receive(:get).and_return([500, nil])

      expect(run_check('ssid')).to have_attributes(status: :fail, message: /answered 500/)
    end
  end

  describe 'checks that are not run' do
    it 'skips each one with a reason' do
      results = %w[recaptcha scholaistic cikgo].map { |check| run_check(check) }

      expect(results.map(&:status)).to all(eq(:skip))
      expect(results.map(&:message)).to all(be_present)
    end
  end
end
