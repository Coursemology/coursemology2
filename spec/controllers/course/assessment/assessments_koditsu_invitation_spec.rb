# frozen_string_literal: true
require 'rails_helper'

RSpec.describe Course::Assessment::AssessmentsController, type: :controller do
  render_views
  let!(:instance) { Instance.default }

  with_tenant(:instance) do
    let(:user) { create(:user) }
    let(:course) { create(:course, creator: user, koditsu_workspace_id: 'workspace') }
    let(:assessment) do
      # Koditsu assessments require an end date.
      create(:assessment, course: course, end_at: 1.day.from_now,
                          is_koditsu_enabled: true, koditsu_assessment_id: 'koditsu-assessment')
    end

    # Declared before the course users below, whose creation would create the course first: a course created before
    # the instance enables Koditsu refuses to enable it.
    before do
      instance.set_component_enabled_boolean!(:course_koditsu_platform_component, true)
      course.set_component_enabled_boolean!(:course_koditsu_platform_component, true)
      controller_sign_in(controller, user)
    end
    # Instance.default is memoised, so the setting would outlive this example's rolled-back transaction.
    after { instance.set_component_enabled_boolean!(:course_koditsu_platform_component, false) }

    let!(:alice) { create(:course_student, course: course, name: 'Alice') }
    let!(:bob) { create(:course_student, course: course, name: 'Bob') }
    let!(:teaching_assistant) { create(:course_teaching_assistant, course: course) }
    let!(:manager) { create(:course_manager, course: course) }
    let!(:observer) { create(:course_observer, course: course) }
    let(:owner) { course.course_users.find_by!(user: user) }

    let(:group) { create(:course_group, course: course, name: 'Tutorial 1') }

    describe '#koditsu_invitees' do
      subject { get :koditsu_invitees, as: :json, params: { course_id: course, id: assessment } }

      it 'lists only the students, by name, with their emails and groups' do
        create(:course_group_student, course: course, group: group, course_user: alice)

        subject
        expect(response).to have_http_status(:ok)
        expected_invitees = [
          { 'id' => alice.id, 'name' => 'Alice', 'email' => alice.user.email, 'groups' => ['Tutorial 1'] },
          { 'id' => bob.id, 'name' => 'Bob', 'email' => bob.user.email, 'groups' => [] }
        ]
        expect(JSON.parse(response.body)['invitees']).to eq(expected_invitees)
      end

      it 'is refused to students' do
        controller_sign_in(controller, alice.user)

        expect { subject }.to raise_exception(CanCan::AccessDenied)
      end

      it 'is a bad request when the assessment is not on Koditsu' do
        assessment.update_columns(koditsu_assessment_id: nil)

        subject
        expect(response).to have_http_status(:bad_request)
      end
    end

    describe '#invite_to_koditsu' do
      let(:invitation_payloads) { [] }

      before do
        allow(KoditsuAsyncApiService).to receive(:new) do |_path, payload|
          invitation_payloads << payload
          instance_double(KoditsuAsyncApiService, post: [201, 'data' => []])
        end
      end

      def invite(course_user_ids)
        post :invite_to_koditsu, as: :json,
                                 params: { course_id: course, id: assessment, course_user_ids: course_user_ids }
      end

      def invited
        invitation_payloads.sole[:users].map { |invitee| [invitee[:email], invitee[:role]] }
      end

      def staff_invitations
        [
          [owner.user.email, 'admin'],
          [manager.user.email, 'admin'],
          [teaching_assistant.user.email, 'candidate'],
          [observer.user.email, 'candidate']
        ]
      end

      it 'invites the selected students and all staff' do
        invite([alice.id])

        expect(response).to have_http_status(:ok)
        expect(invited).to match_array(staff_invitations + [[alice.user.email, 'candidate']])
      end

      it 'ignores selected course users who are not students of this course' do
        other_course_student = create(:course_student)

        invite([other_course_student.id])

        expect(response).to have_http_status(:ok)
        expect(invited).to match_array(staff_invitations)
      end

      it 'refuses a request that selects no students' do
        expect { invite([]) }.to raise_error(ActionController::ParameterMissing)
        expect(invitation_payloads).to be_empty
      end
    end
  end
end
