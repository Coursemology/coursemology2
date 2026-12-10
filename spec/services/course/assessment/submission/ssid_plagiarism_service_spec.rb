# frozen_string_literal: true
require 'rails_helper'

RSpec.describe Course::Assessment::Submission::SsidPlagiarismService do
  let(:instance) { Instance.default }

  with_tenant(:instance) do
    let(:course) { create(:course) }
    let(:assessment) { create(:assessment, :published_with_programming_question, course: course) }
    let!(:submission1) { create(:course_assessment_submission, :submitted, assessment: assessment, course: course) }
    let!(:submission2) { create(:course_assessment_submission, :submitted, assessment: assessment, course: course) }

    subject { described_class.new(course, assessment) }

    let(:stubs) { Faraday::Adapter::Test::Stubs.new }
    let(:connection) do
      Faraday.new(url: 'http://localhost:53897') do |builder|
        builder.request :multipart
        builder.adapter :test, stubs
      end
    end

    before do
      allow_any_instance_of(SsidAsyncApiService).to receive(:connection).and_return(connection)
      allow_any_instance_of(Course::Assessment::Submission::SsidZipDownloadService).to receive(:download_and_zip).
        and_return([File.join(Rails.root, 'spec/fixtures/course/ssid/submissions.zip')])
    end

    after do
      stubs.verify_stubbed_calls
    end

    describe '#initialize' do
      it 'initializes with course and assessment' do
        service = described_class.new(course, assessment)
        expect(service.instance_variable_get(:@course)).to eq(course)
        expect(service.instance_variable_get(:@main_assessment)).to eq(assessment)
      end
    end

    describe '#start_plagiarism_check' do
      # Records the SSID and S3 calls in order, so examples can check that the scan waits for the upload.
      let(:requests) { [] }
      let(:upload_statuses) { [Ssid::ApiStubs::FETCH_UPLOAD_STATUS_SUCCESSFUL] }
      let(:presigned_upload) { Ssid::ApiStubs::GET_PRESIGNED_UPLOAD_URL_SUCCESS }

      def json_response(stub)
        [stub[:status], { 'Content-Type': 'application/json' }, stub[:body]]
      end

      def stub_create_folder
        stubs.post('/folders') { json_response(Ssid::ApiStubs::CREATE_FOLDER_SUCCESS) }
      end

      def stub_presigned_upload
        stubs.post(/folders\/.*\/uploads/) do |env|
          expect(env[:url].path).to eq("/folders/#{assessment.ssid_folder_id}/uploads")
          requests << :presign
          json_response(presigned_upload)
        end
      end

      def stub_s3_upload
        stubs.post('/') do |env|
          body = env[:body].read
          expect(body).to include('base64encodedpolicy')
          expect(body.index('name="policy"')).to be < body.index('name="file"')
          requests << :s3_upload
          [Ssid::ApiStubs::S3_UPLOAD_SUCCESS[:status], {}, Ssid::ApiStubs::S3_UPLOAD_SUCCESS[:body]]
        end
      end

      # Replies with each status in turn, then repeats the last one.
      def stub_upload_status
        statuses = upload_statuses.dup
        stubs.get(/folders\/.*\/uploads\/latest/) do |env|
          expect(env[:url].path).to eq("/folders/#{assessment.ssid_folder_id}/uploads/latest")
          requests << :upload_status
          json_response((statuses.size > 1) ? statuses.shift : statuses.first)
        end
      end

      def stub_scan
        stubs.post(/folders\/.*\/plagiarism-checks/) do |env|
          expect(env[:url].to_s).to include("/folders/#{assessment.ssid_folder_id}/plagiarism-checks")
          requests << :scan
          json_response(Ssid::ApiStubs::SEND_PLAGIARISM_CHECK_SUCCESS)
        end
      end

      before do
        allow_any_instance_of(described_class).to receive(:sleep)
        stub_create_folder
        stub_presigned_upload
      end

      context 'when SSID imports the upload' do
        let(:upload_statuses) do
          [Ssid::ApiStubs::FETCH_UPLOAD_STATUS_PROCESSING, Ssid::ApiStubs::FETCH_UPLOAD_STATUS_SUCCESSFUL]
        end

        before do
          stub_s3_upload
          stub_upload_status
          stub_scan
          stubs.get(/folders\/.*\/plagiarism-checks/) do |env|
            expect(env[:url].to_s).to include("/folders/#{assessment.ssid_folder_id}/plagiarism-checks")
            json_response(Ssid::ApiStubs::FETCH_PLAGIARISM_CHECK_SUCCESSFUL)
          end
        end

        it 'starts the scan only after the upload is imported' do
          subject.start_plagiarism_check
          expect(requests).to eq([:presign, :s3_upload, :upload_status, :upload_status, :scan])

          response = subject.fetch_plagiarism_check_result
          expect(response['status']).to eq('successful')
        end
      end

      context 'when the submissions are split across several zip files' do
        let(:zip_file) { File.join(Rails.root, 'spec/fixtures/course/ssid/submissions.zip') }

        before do
          allow_any_instance_of(Course::Assessment::Submission::SsidZipDownloadService).
            to receive(:download_and_zip).and_return([zip_file, zip_file])
          stub_s3_upload
          stub_upload_status
          stub_scan
        end

        it 'uploads each zip file to its own presigned URL and waits for each import' do
          subject.start_plagiarism_check
          expect(requests).to eq(
            [:presign, :s3_upload, :upload_status, :presign, :s3_upload, :upload_status, :scan]
          )
        end
      end

      context 'when SSID fails to import the upload' do
        let(:upload_statuses) { [Ssid::ApiStubs::FETCH_UPLOAD_STATUS_FAILED] }

        before do
          stub_s3_upload
          stub_upload_status
        end

        it 'raises without starting the scan' do
          expect { subject.start_plagiarism_check }.to raise_error(SsidError)
          expect(requests).not_to include(:scan)
        end
      end

      context 'when SSID does not finish importing the upload in time' do
        let(:upload_statuses) { [Ssid::ApiStubs::FETCH_UPLOAD_STATUS_PROCESSING] }

        before do
          stub_const("#{described_class}::UPLOAD_IMPORT_TIMEOUT", 0.seconds)
          # With no time to wait, polling again means the deadline was ignored; fail instead of looping forever.
          allow_any_instance_of(described_class).to receive(:sleep).and_raise('polled past the import deadline')
          stub_s3_upload
          stub_upload_status
        end

        it 'raises without starting the scan' do
          expect { subject.start_plagiarism_check }.to raise_error(SsidError)
          expect(requests).not_to include(:scan)
        end
      end

      context 'when the presigned URL is not on the upload whitelist' do
        let(:presigned_upload) do
          { status: 200,
            body: { payload: { data: { url: 'https://untrusted.example.com/', fields: {} } } }.to_json }
        end

        it 'raises without uploading the submissions' do
          expect { subject.start_plagiarism_check }.to raise_error(SsidError)
          expect(requests).to eq([:presign])
        end
      end
    end

    describe '#fetch_plagiarism_result' do
      let(:limit) { 100 }
      let(:offset) { 200 }
      before do
        stubs.get(/folders\/.*\/plagiarism-checks\/latest\/submission-pairs/) do |env|
          expect(env[:url].to_s).to include(
            "/folders/#{assessment.ssid_folder_id}/plagiarism-checks/latest/submission-pairs"
          )
          expect(env[:params]['limit'].to_s).to eq('100')
          expect(env[:params]['offset'].to_s).to eq('200')
          [Ssid::ApiStubs::FETCH_SSID_SUBMISSION_PAIR_DATA_SUCCESS[:status],
           { 'Content-Type' => 'application/json' },
           Ssid::ApiStubs::FETCH_SSID_SUBMISSION_PAIR_DATA_SUCCESS[:body]]
        end
      end

      it 'fetches plagiarism results successfully' do
        results = subject.fetch_plagiarism_result(limit, offset)
        expect(results).to be_an(Array)
      end
    end

    describe '#download_submission_pair_result' do
      let(:submission_pair_id) { '641eb301-ffbc-44ce-838e-bf5679f990e1' }
      before do
        stubs.get(/submission-pairs\/.*\/report/) do |env|
          expect(env[:url].to_s).to include("/submission-pairs/#{submission_pair_id}/report")
          [Ssid::ApiStubs::DOWNLOAD_SUBMISSION_PAIR_RESULT_SUCCESS[:status],
           { 'Content-Type' => 'application/json' },
           Ssid::ApiStubs::DOWNLOAD_SUBMISSION_PAIR_RESULT_SUCCESS[:body]]
        end
      end

      it 'returns the report content' do
        result = subject.download_submission_pair_result(submission_pair_id)
        expect(result).to eq('<html><body>Report content</body></html>')
      end
    end

    describe '#share_submission_pair_result' do
      let(:submission_pair_id) { '641eb301-ffbc-44ce-838e-bf5679f990e1' }
      before do
        stubs.post('/shared-resources') do |env|
          expect(env[:body]).to eq({
            resourceType: 'submission_pair',
            resourceId: submission_pair_id
          }.to_json)
          [Ssid::ApiStubs::CREATE_SHARED_RESOURCE_LINK_SUCCESS[:status],
           { 'Content-Type' => 'application/json' },
           Ssid::ApiStubs::CREATE_SHARED_RESOURCE_LINK_SUCCESS[:body]]
        end
      end

      it 'creates shared link and returns URL' do
        url = subject.share_submission_pair_result(submission_pair_id)
        expect(url).to eq('https://ssid.comp.nus.edu.sg/shared-urls/-o3Gs5JjySuiKWeIxo4Q4sVYesw0E_he_LH__MK-440')
      end
    end
  end
end
