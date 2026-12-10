# frozen_string_literal: true
class Course::Assessment::Submission::SsidPlagiarismService
  include Course::SsidFolderConcern

  POLL_INTERVAL_SECONDS = 2
  UPLOAD_IMPORT_TIMEOUT = 3.minutes

  def initialize(course, assessment)
    @course = course
    @main_assessment = assessment
    @linked_assessments = assessment.all_linked_assessments
  end

  def start_plagiarism_check
    create_ssid_folders
    run_upload_answers
    send_plagiarism_check_request
  end

  def fetch_plagiarism_result(limit, offset)
    submission_pair_data = fetch_ssid_submission_pair_data(limit, offset)
    submission_pair_data.map do |pair|
      base_submission_id = ssid_submission_to_submission_id(pair['baseSubmission'])
      compared_submission_id = ssid_submission_to_submission_id(pair['comparedSubmission'])
      {
        base_submission_id: base_submission_id,
        compared_submission_id: compared_submission_id,
        similarity_score: pair['similarityScore'],
        submission_pair_id: pair['id']
      }
    end
  end

  def download_submission_pair_result(submission_pair_id)
    ssid_api_service = SsidAsyncApiService.new(
      "submission-pairs/#{submission_pair_id}/report", {}
    )
    response_status, response_body = ssid_api_service.get
    raise SsidError, { status: response_status, body: response_body } unless response_status == 200

    response_body['message']
  end

  def share_submission_pair_result(submission_pair_id)
    response = create_ssid_shared_resource_link('submission_pair', submission_pair_id)
    response['sharedUrl']
  end

  def share_assessment_result
    response = create_ssid_shared_resource_link('report', @main_assessment.ssid_folder_id)
    response['sharedUrl']
  end

  def fetch_plagiarism_check_result
    ssid_api_service = SsidAsyncApiService.new("folders/#{@main_assessment.ssid_folder_id}/plagiarism-checks", {})
    response_status, response_body = ssid_api_service.get
    raise SsidError, { status: response_status, body: response_body } unless response_status == 200

    response_body['payload']['data']
  end

  private

  def create_ssid_folders
    @linked_assessments.each do |assessment|
      sync_assessment_ssid_folder(assessment.course, assessment)
    end
  end

  def run_upload_answers
    @linked_assessments.each do |assessment|
      service = Course::Assessment::Submission::SsidZipDownloadService.new(assessment)
      service.download_and_zip.each do |zip_file|
        upload_zip_file(assessment.ssid_folder_id, zip_file)
        # SSID imports each upload in a background worker and only reports the status of the newest upload
        # in a folder, so each part must finish importing before the next one is created.
        wait_for_upload_import(assessment.ssid_folder_id)
      end
    ensure
      service&.cleanup
    end
  end

  def upload_zip_file(folder_id, zip_file)
    upload_url, upload_fields = request_presigned_upload(folder_id)
    # S3 ignores any form fields after the file, so the file must come last.
    form_data = upload_fields.merge('file' => Faraday::Multipart::FilePart.new(zip_file, 'application/zip'))
    response_status, response_body = SsidAsyncApiService.new('', {}, upload_url).post_multipart(form_data)
    raise SsidError, { status: response_status, body: response_body } unless response_status == 204
  end

  # Presigned URLs expire after a few minutes, so request one per zip file right before uploading it.
  def request_presigned_upload(folder_id)
    response_status, response_body = SsidAsyncApiService.new("folders/#{folder_id}/uploads", {}).post
    raise SsidError, { status: response_status, body: response_body } unless response_status == 200

    data = response_body['payload']['data']
    unless SsidAsyncApiService.upload_url_allowed?(data['url'])
      raise SsidError, { status: 500, body: 'Untrusted SSID upload URL' }
    end

    [data['url'], data['fields']]
  end

  def wait_for_upload_import(folder_id)
    deadline = Time.current + UPLOAD_IMPORT_TIMEOUT
    loop do
      status = fetch_latest_upload_status(folder_id)
      return if status == 'successful'
      raise SsidError, { status: 500, body: "SSID upload #{status}" } if status == 'failed'
      raise SsidError, { status: 504, body: "SSID upload still #{status}" } if Time.current >= deadline

      sleep(POLL_INTERVAL_SECONDS)
    end
  end

  def fetch_latest_upload_status(folder_id)
    response_status, response_body = SsidAsyncApiService.new("folders/#{folder_id}/uploads/latest", {}).get
    raise SsidError, { status: response_status, body: response_body } unless response_status == 200

    response_body['payload']['data']['status']
  end

  def send_plagiarism_check_request
    ssid_api_service = SsidAsyncApiService.new("folders/#{@main_assessment.ssid_folder_id}/plagiarism-checks", {
      comparedFolderIds: @linked_assessments.pluck(:ssid_folder_id)
    })
    response_status, response_body = ssid_api_service.post
    raise SsidError, { status: response_status, body: response_body } unless response_status == 202
  end

  def ssid_submission_to_submission_id(ssid_submission)
    ssid_submission['name'].split('_').first.to_i
  end

  def fetch_ssid_submission_pair_data(limit, offset)
    ssid_api_service = SsidAsyncApiService.new(
      "folders/#{@main_assessment.ssid_folder_id}/plagiarism-checks/latest/submission-pairs",
      { limit: limit, offset: offset }
    )
    response_status, response_body = ssid_api_service.get
    raise SsidError, { status: response_status, body: response_body } unless [200, 204].include?(response_status)

    response_body['payload']['data']
  end

  def create_ssid_shared_resource_link(resource_type, resource_id)
    ssid_api_service = SsidAsyncApiService.new('shared-resources', {
      resourceType: resource_type,
      resourceId: resource_id
    })
    response_status, response_body = ssid_api_service.post
    raise SsidError, { status: response_status, body: response_body } unless [200, 201].include?(response_status)

    response_body['payload']['data']
  end
end
