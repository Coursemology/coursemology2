# frozen_string_literal: true
require 'net/smtp'

# Sends a light, read-only request with each credential the app holds, to confirm they all still work after one is
# rotated. Each result is printed to stdout as one JSON line for CloudWatch to pick up, and each failure is also
# reported to Rollbar.
module CredentialsSmokeTest
  class MissingCredentialError < StandardError; end
  class SkippedError < StandardError; end

  Result = Struct.new(:check, :status, :message, :error, keyword_init: true) do
    def failed?
      status == :fail
    end
  end

  # Each name runs the matching `check_<name>` method, which raises if a credential is missing or rejected. The
  # `credentials` check is not listed: it always runs first, before the app boots.
  CHECKS = %w[
    database redis keycloak s3 smtp openai rollbar recaptcha
    codaveri koditsu ssid scholaistic cikgo
  ].freeze

  TIMEOUT_SECONDS = 10
  LOG_EVENT = 'credentials_smoke_test'
  ROLLBAR_ENVIRONMENTS_URL = 'https://api.rollbar.com/api/1/environments'
  # Made-up resources, so the answers tell a rejected credential apart from a missing resource.
  S3_MISSING_KEY = 'uploads/credentials-smoke-test/missing'
  KODITSU_MISSING_ASSESSMENT_ID = '000000000000000000000000'
  SSID_MISSING_FOLDER_ID = '00000000-0000-0000-0000-000000000000'

  class << self
    def run_check(check)
      result = attempt(check)
      payload = result.to_h.slice(:check, :status, :message).compact
      if result.failed?
        log('ERROR', payload)
        report_to_rollbar(result)
      else
        log('INFO', payload)
      end
      result
    end

    def log_summary(results)
      log('INFO', { summary: results.map(&:status).tally })
    end

    private

    def attempt(check)
      send(:"check_#{check}")
      Result.new(check: check, status: :pass)
    rescue SkippedError => e
      Result.new(check: check, status: :skip, message: e.message)
    rescue StandardError => e
      Result.new(check: check, status: :fail, message: "#{e.class}: #{e.message}", error: e)
    end

    # One JSON object per line, so CloudWatch metric filters can match on fields, e.g.
    # { $.event = "credentials_smoke_test" && $.status = "fail" }.
    def log(level, payload)
      $stdout.puts({ time: Time.now.utc.iso8601, level: level, event: LOG_EVENT, **payload }.to_json)
      $stdout.flush
    end

    # Sent synchronously, because the app's usual Sidekiq handler needs Redis, whose credentials may be the ones that
    # failed. Rollbar is only installed in production.
    def report_to_rollbar(result)
      return unless defined?(Rollbar)

      Rollbar.with_config(use_async: false) do
        Rollbar.error(result.error, "Credentials smoke test failed: #{result.check}", check: result.check)
      end
    end

    # Returns the values at the given paths, raising rather than returning a missing value.
    def credentials!(*paths)
      values = paths.to_h { |path| [path.join('.'), Rails.application.credentials.dig(*path)] }
      missing = values.select { |_, value| value.blank? }.keys
      raise MissingCredentialError, "Missing from the credentials file: #{missing.join(', ')}" if missing.any?

      values.values
    end

    def credential!(*path)
      credentials!(path).first
    end

    def skip!(reason)
      raise SkippedError, reason
    end

    # Runs before the app boots. A key that doesn't match the file never gets
    # this far: loading ActiveRecord's rake tasks parses config/database.yml, which decrypts the file, so Rails raises
    # ActiveSupport::MessageEncryptor::InvalidMessage before any task runs. This catches what Rails lets through
    # instead: a missing key or file leaves the credentials empty, and the app only fails later.
    def check_credentials
      credentials = Rails.application.credentials
      if credentials.key.blank?
        raise MissingCredentialError,
              "No key for #{credentials.content_path}: set RAILS_MASTER_KEY or add #{credentials.key_path}"
      end
      raise MissingCredentialError, "#{credentials.content_path} does not exist" unless credentials.content_path.exist?
      raise "#{credentials.content_path} is empty" if credentials.config.blank?
    end

    # Only production reads the database login from the credentials file.
    def check_database
      credentials!(%i[production_database username], %i[production_database password]) if Rails.env.production?
      ActiveRecord::Base.with_connection { |connection| connection.select_value('SELECT 1') }
    end

    # Only production's Redis needs the password from the credentials file.
    def check_redis
      credential!(:redis, :password) if Rails.env.production?
      REDIS.ping
    end

    # Uses the backend client the way the app does: a client-credentials token (KeycloakAdminService), a client lookup
    # with it, token introspection (Authentication::KeycloakVerificationService), and the JWKS and issuer that
    # Authentication::JwtVerificationService checks user tokens against.
    def check_keycloak
      client_id, client_secret, frontend_client_id, introspection_url, jwks_url, issuer = credentials!(
        %i[keycloak backend client_id], %i[keycloak backend client_secret], %i[keycloak frontend client_id],
        %i[keycloak introspection_url], %i[keycloak jwks_url], %i[keycloak iss]
      )
      token = JSON.parse(Keycloak::Client.get_token_by_client_credentials(client_id, client_secret))['access_token']

      clients = JSON.parse(Keycloak::Admin.get_clients({ clientId: frontend_client_id }, token))
      raise "Keycloak has no frontend client #{frontend_client_id}" if clients.empty?

      introspection = Keycloak::Client.get_token_introspection(token, client_id, client_secret, introspection_url)
      raise 'Keycloak introspection reports the backend token as inactive' unless JSON.parse(introspection)['active']

      # Service-account tokens have a different audience from user tokens, so only the signature and issuer are checked.
      jwks = JSON.parse(http_get(jwks_url).body, symbolize_names: true)
      JWT.decode(token, nil, true, algorithms: 'RS256', iss: issuer, verify_iss: true, jwks: jwks)
    end

    # S3 answers NoSuchKey (404) for a missing object only once it has accepted the key pair and allowed it to read the
    # bucket, and only if it may also list the bucket. A rejected key pair gets InvalidAccessKeyId or
    # SignatureDoesNotMatch, and a key that may not read or list the bucket gets AccessDenied (403).
    def check_s3
      access_key_id, secret_access_key, region, bucket = credentials!(
        %i[aws s3_file_bucket access_key_id], %i[aws s3_file_bucket secret_access_key],
        %i[aws s3_file_bucket region], %i[aws s3_file_bucket bucket]
      )
      client = Aws::S3::Client.new(region: region, credentials: Aws::Credentials.new(access_key_id, secret_access_key),
                                   http_open_timeout: TIMEOUT_SECONDS, http_read_timeout: TIMEOUT_SECONDS)
      client.get_object(bucket: bucket, key: S3_MISSING_KEY)
    rescue Aws::S3::Errors::NoSuchKey
      nil
    end

    # Logs in with the settings ActionMailer uses (config/initializers/smtp_settings.rb), then disconnects without
    # sending anything. SES checks SMTP credentials at login, answering 535 if it rejects them.
    def check_smtp
      credentials!(%i[smtp username], %i[smtp password])
      settings = ActionMailer::Base.smtp_settings

      smtp = Net::SMTP.new(settings[:address], settings[:port])
      smtp.open_timeout = TIMEOUT_SECONDS
      smtp.read_timeout = TIMEOUT_SECONDS
      smtp.start(helo: settings[:domain] || 'localhost', user: settings[:user_name], secret: settings[:password],
                 authtype: settings[:authentication])
    ensure
      smtp.finish if smtp&.started?
    end

    # Listing models is free and changes nothing.
    def check_openai
      OpenAI::Client.new(access_token: credential!(:openai, :api_key), request_timeout: TIMEOUT_SECONDS).models.list
    end

    # Needs a token with read scope as well as post_server_item. Listing the project's environments is a light read.
    def check_rollbar
      access_token, = credentials!(%i[rollbar access_token], %i[rollbar environment])
      http_get(ROLLBAR_ENVIRONMENTS_URL, 'X-Rollbar-Access-Token' => access_token)
    end

    # Google's siteverify only checks the secret key alongside a solved challenge, and answers every made-up token
    # with invalid-input-response whatever the key.
    def check_recaptcha
      skip!('Needs a solved challenge to check; submit the sign-up form instead')
    end

    def check_codaveri
      credentials!(%i[codaveri url], %i[codaveri api_key])
      status, body = CodaveriAsyncApiService.new('runtimes', nil).get
      raise "Codaveri answered #{status}: #{body['message']}" unless status == 200 && body['success']
    end

    # Koditsu answers 403 for an assessment that doesn't exist, and 401 for a rejected API key. A 403 can also mean
    # the key lacks permissions, which this does not tell apart yet. The client reports connection errors as 500.
    def check_koditsu
      credentials!(%i[koditsu api_url], %i[koditsu api_key])
      status, = KoditsuAsyncApiService.new("api/assessment/#{KODITSU_MISSING_ASSESSMENT_ID}", nil).get
      raise "Koditsu answered #{status}" unless (200..299).cover?(status) || status == 403
    end

    # SSID checks the API key before looking up the folder: 401 for a rejected key, then 404 for a folder that doesn't
    # exist. Like any request with an API key, this also updates the key's last-used time in SSID.
    def check_ssid
      credentials!(%i[ssid url], %i[ssid api_key])
      status, = SsidAsyncApiService.new("folders/#{SSID_MISSING_FOLDER_ID}", {}).get
      raise "SSID answered #{status}" unless status == 404
    end

    # Sister services: placeholders until each team confirms a read-only endpoint to call.

    # TODO: call a read-only endpoint with SCHOLAISTIC_API_BASE_URL and SCHOLAISTIC_API_KEY (see
    # ScholaisticApiService). These are still environment variables, not in the credentials file.
    def check_scholaistic
      skip!('Awaiting a read-only endpoint from the ScholAistic team')
    end

    # TODO: call a read-only endpoint with CIKGO_ENDPOINT and CIKGO_API_KEY (see Cikgo::Service). These are still
    # environment variables, not in the credentials file.
    def check_cikgo
      skip!('Awaiting a read-only endpoint from the Cikgo team')
    end

    # Raises unless the response is a 2xx.
    def http_get(url, headers = {})
      uri = URI(url)
      options = { use_ssl: uri.scheme == 'https', open_timeout: TIMEOUT_SECONDS, read_timeout: TIMEOUT_SECONDS }
      response = Net::HTTP.start(uri.host, uri.port, **options) { |http| http.get(uri.request_uri, headers) }
      response.value
      response
    end
  end
end

namespace :credentials do
  # Run after rotating a credential. Name checks to run only those, e.g. rake 'credentials:smoke_test[keycloak,s3]';
  # see CredentialsSmokeTest::CHECKS. Exits with status 1 if any check fails.
  desc 'Send a read-only request with each credential to confirm it still works'
  task :smoke_test do |_, args|
    checks = args.extras.presence || CredentialsSmokeTest::CHECKS
    unknown = checks - CredentialsSmokeTest::CHECKS
    if unknown.any?
      abort("Unknown checks: #{unknown.join(', ')}. Choose from: #{CredentialsSmokeTest::CHECKS.join(', ')}")
    end

    # Booting the app reads the credentials file, so check that it decrypts before loading the app.
    results = [CredentialsSmokeTest.run_check('credentials')]
    unless results.first.failed?
      Rake::Task[:environment].invoke
      results += checks.map { |check| CredentialsSmokeTest.run_check(check) }
    end
    CredentialsSmokeTest.log_summary(results)
    exit(1) if results.any?(&:failed?)
  end
end
