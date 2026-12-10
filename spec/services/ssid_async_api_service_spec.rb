# frozen_string_literal: true
require 'rails_helper'

# The SSID URL, API key and upload whitelist come from the `ssid` section of Rails credentials; the test
# credentials hold the placeholder values used here.
RSpec.describe SsidAsyncApiService do
  describe 'requests' do
    let(:stubs) { Faraday::Adapter::Test::Stubs.new }

    # Keeps the service's own middleware (authorization, multipart) and only swaps the adapter.
    before do
      allow(Faraday).to receive(:new).and_wrap_original do |original, **options, &block|
        original.call(**options) do |builder|
          block.call(builder)
          builder.adapter :test, stubs
        end
      end
    end

    after { stubs.verify_stubbed_calls }

    it 'sends the API key to SSID' do
      stubs.post('/folders') do |env|
        expect(env[:request_headers]['Authorization']).to eq('Bearer REDACTED')
        [200, { 'Content-Type': 'application/json' }, { payload: {} }.to_json]
      end

      status, = described_class.new('folders', {}).post
      expect(status).to eq(200)
    end

    it 'does not send the API key to a presigned upload URL' do
      stubs.post('https://bucket.s3.amazonaws.com/') do |env|
        expect(env[:request_headers]).not_to have_key('Authorization')
        [204, {}, '']
      end

      form_data = { 'key' => 'folder/upload',
                    'file' => Faraday::Multipart::FilePart.new(
                      File.join(Rails.root, 'spec/fixtures/course/ssid/submissions.zip'), 'application/zip'
                    ) }
      status, = described_class.new('', {}, 'https://bucket.s3.amazonaws.com/').post_multipart(form_data)
      expect(status).to eq(204)
    end
  end

  describe '.upload_url_allowed?' do
    it 'allows URLs matching the whitelist pattern' do
      expect(described_class.upload_url_allowed?('http://localhost:53897/')).to be(true)
    end

    it 'rejects URLs on other hosts' do
      expect(described_class.upload_url_allowed?('http://localhost:53897.example.com/')).to be(false)
      expect(described_class.upload_url_allowed?('https://example.com/?http://localhost:53897/')).to be(false)
    end

    it 'rejects every URL when no pattern is configured' do
      allow(Rails.application.credentials).to receive(:dig).and_call_original
      allow(Rails.application.credentials).to receive(:dig).with(:ssid, :upload_whitelist_pattern).and_return(nil)

      expect(described_class.upload_url_allowed?('http://localhost:53897/')).to be(false)
    end
  end
end
