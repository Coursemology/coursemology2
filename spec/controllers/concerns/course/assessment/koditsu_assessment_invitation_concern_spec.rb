# frozen_string_literal: true
require 'rails_helper'

RSpec.describe Course::Assessment::KoditsuAssessmentInvitationConcern do
  let!(:instance) { Instance.default }
  with_tenant(:instance) do
    class self::DummyController < ApplicationController
      include Course::Assessment::KoditsuAssessmentInvitationConcern
    end

    let!(:dummy_controller) { self.class::DummyController.new }

    describe '#send_invitation_for_koditsu_assessment' do
      let(:course) { create(:course) }
      let(:assessment) { create(:assessment, course: course, end_at: 1.day.from_now, koditsu_assessment_id: 'id') }
      let!(:students) { create_list(:course_student, 2, course: course) }

      it 'invites everyone in the course when no course users are given, as the scheduled invitation does' do
        payloads = []
        allow(KoditsuAsyncApiService).to receive(:new) do |_path, payload|
          payloads << payload
          instance_double(KoditsuAsyncApiService, post: [201, 'data' => []])
        end

        dummy_controller.send(:send_invitation_for_koditsu_assessment, assessment)

        expect(payloads.sole[:users].pluck(:email)).to match_array(course.course_users.map { |cu| cu.user.email })
        expect(payloads.sole[:users].size).to eq(students.size + 1) # The course's creator is its owner.
      end
    end

    context 'upon receiving all success response from API call' do
      let(:response) do
        JSON.parse(
          File.read(File.join(Rails.root,
                              'spec/fixtures/course/koditsu/koditsu_invitation_success_response_test.json'))
        )
      end

      it 'will render as successfully invited to Koditsu' do
        success = dummy_controller.send(:all_invitation_successful?, response['data'])

        expect(success).to be(true)
      end
    end

    context 'upon receiving all success response from API call' do
      let(:response) do
        JSON.parse(
          File.read(File.join(Rails.root,
                              'spec/fixtures/course/koditsu/koditsu_invitation_some_duplicate_response_test.json'))
        )
      end

      it 'will render as successfully invited to Koditsu' do
        success = dummy_controller.send(:all_invitation_successful?, response['data'])

        expect(success).to be(true)
      end
    end

    context 'upon receiving partial failure due to other causes from API call' do
      let(:response) do
        JSON.parse(
          File.read(File.join(Rails.root,
                              'spec/fixtures/course/koditsu/koditsu_invitation_some_error_response_test.json'))
        )
      end

      it 'will render as successfully invited to Koditsu' do
        success = dummy_controller.send(:all_invitation_successful?, response['data'])

        expect(success).to be(false)
      end
    end
  end
end
