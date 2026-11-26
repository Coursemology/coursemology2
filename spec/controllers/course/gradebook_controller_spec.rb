# frozen_string_literal: true
require 'rails_helper'

RSpec.describe Course::GradebookController, type: :controller do
  let(:instance) { Instance.default }

  with_tenant(:instance) do
    let(:course) { create(:course) }
    let(:student) { create(:course_user, :student, course: course) }
    let(:staff) { create(:course_user, :teaching_assistant, course: course) }
    let(:manager) { create(:course_user, :manager, course: course) }

    describe '#index' do
      render_views
      subject { get :index, params: { course_id: course.id }, format: :json }

      context 'when the gradebook component is disabled' do
        let(:ta) { create(:course_teaching_assistant, course: course) }

        before do
          controller_sign_in(controller, ta.user)
          allow(controller).to receive_message_chain('current_component_host.[]').and_return(nil)
        end

        it 'raises a component not found error' do
          expect { subject }.to raise_error(ComponentNotFoundError)
        end
      end

      context 'when a student visits the page' do
        let(:student) { create(:course_student, course: course) }
        before { controller_sign_in(controller, student.user) }

        it { expect { subject }.to raise_error(CanCan::AccessDenied) }
      end

      context 'when a teaching assistant visits the page' do
        let(:ta) { create(:course_teaching_assistant, course: course) }
        before { controller_sign_in(controller, ta.user) }

        it { expect { subject }.to raise_error(CanCan::AccessDenied) }
      end

      context 'when a manager visits the page' do
        let(:manager) { create(:course_manager, course: course) }
        before { controller_sign_in(controller, manager.user) }

        it { expect(subject).to be_successful }

        it 'returns all required top-level keys' do
          subject
          data = JSON.parse(response.body)
          %w[categories tabs assessments students submissions].each do |key|
            expect(data).to have_key(key), "expected response to have key '#{key}'"
          end
        end

        it 'serializes courseMaxLevel and a default levelContribution' do
          subject
          data = JSON.parse(response.body)
          expect(data).to have_key('courseMaxLevel')
          expect(data['courseMaxLevel']).to be_a(Integer)
          expect(data['levelContribution']).to include(
            'enabled' => false, 'formula' => '', 'weight' => 0, 'show' => false
          )
          expect(data['levelContribution']).to include('clamp' => true)
        end

        it 'includes levelContribution (null) on each student when level contribution disabled' do
          subject
          data = JSON.parse(response.body)
          data['students'].each do |s|
            expect(s).to have_key('levelContribution')
            expect(s['levelContribution']).to be_nil
          end
        end
      end

      context 'when an observer visits the page' do
        let(:observer) { create(:course_observer, course: course) }
        before { controller_sign_in(controller, observer.user) }

        it { expect { subject }.to raise_error(CanCan::AccessDenied) }
      end

      context 'with a published assessment and a graded submission' do
        let(:ta) { create(:course_teaching_assistant, course: course) }
        let(:tab) { course.assessment_categories.first.tabs.first }
        let!(:assessment) do
          create(:course_assessment_assessment, :published_with_mcq_question,
                 course: course, tab: tab)
        end
        let!(:student) { create(:course_student, course: course) }
        let!(:submission) do
          create(:course_assessment_submission, :graded,
                 assessment: assessment, creator: student.user)
        end

        before do
          submission.answers.update_all(grade: 5.0, current_answer: true)
          controller_sign_in(controller, manager.user)
        end

        it 'includes the assessment in the assessments array' do
          subject
          data = JSON.parse(response.body)
          expect(data['assessments'].map { |a| a['id'] }).to include(assessment.id)
        end

        it 'includes the tab in the tabs array' do
          subject
          data = JSON.parse(response.body)
          expect(data['tabs'].map { |t| t['id'] }).to include(tab.id)
        end

        it 'includes the category in the categories array' do
          subject
          data = JSON.parse(response.body)
          expect(data['categories'].map { |c| c['id'] }).to include(tab.category.id)
        end

        it 'includes the student with email and level in the students array' do
          subject
          data = JSON.parse(response.body)
          student_data = data['students'].find { |s| s['id'] == student.user_id }
          expect(student_data).not_to be_nil
          expect(student_data).to have_key('email')
          expect(student_data).to have_key('externalId')
          expect(student_data['externalId']).to be_nil
          expect(student_data).to have_key('level')
          expect(student_data['level']).to be_a(Integer)
        end

        it 'leaves internal-assessment grades out of the submissions array' do
          subject
          data = JSON.parse(response.body)
          expect(data['submissions'].select { |s| s['assessmentId'] == assessment.id }).to be_empty
        end

        it 'returns a positive maxGrade for the assessment' do
          subject
          data = JSON.parse(response.body)
          assessment_data = data['assessments'].find { |a| a['id'] == assessment.id }
          expect(assessment_data['maxGrade'].to_f).to be > 0
        end
      end

      context 'with weighted view enabled and a level config with formula_ast' do
        let(:manager) { create(:course_manager, course: course) }
        let!(:student_cu) { create(:course_student, course: course) }

        before do
          # Enable weighted view via the persisted course component setting, so the
          # controller's @settings.weighted_view_enabled reads true on the real request.
          gradebook_settings = Course::Settings::GradebookComponent.new(
            double(current_course: course, key: Course::GradebookComponent.key)
          )
          gradebook_settings.weighted_view_enabled = true
          course.save!
          controller_sign_in(controller, manager.user)
          # Create a level config with a known AST: formula = 'level * 0.5'
          ast = {
            'type' => 'binop', 'op' => '*',
            'left' => { 'type' => 'var', 'name' => 'level' },
            'right' => { 'type' => 'num', 'value' => 0.5 }
          }
          Course::Gradebook::LevelConfig.upsert_for(
            course: course,
            attrs: { enabled: true, formula: 'level * 0.5', formula_ast: ast, weight: 10, show: false }
          )
        end

        it 'includes levelContribution on each student' do
          get :index, params: { course_id: course.id }, format: :json
          data = JSON.parse(response.body)
          student_data = data['students'].find { |s| s['id'] == student_cu.user_id }
          expect(student_data).not_to be_nil
          expect(student_data).to have_key('levelContribution')
          # level is 0 initially; 0 * 0.5 = 0.0
          expect(student_data['levelContribution'].to_f).to be_within(0.001).of(0.0)
        end
      end

      context 'with weighted view enabled, a level config, and a student above level 0' do
        let(:manager) { create(:course_manager, course: course) }
        let!(:level1) { create(:course_level, course: course, experience_points_threshold: 100) }
        let!(:student_cu) { create(:course_student, course: course) }
        let!(:exp_record) do
          create(:course_experience_points_record, course_user: student_cu, points_awarded: 500)
        end

        before do
          gradebook_settings = Course::Settings::GradebookComponent.new(
            double(current_course: course, key: Course::GradebookComponent.key)
          )
          gradebook_settings.weighted_view_enabled = true
          course.save!
          controller_sign_in(controller, manager.user)
          # formula = 'level' → contribution equals the student's level_number.
          Course::Gradebook::LevelConfig.upsert_for(
            course: course,
            attrs: { enabled: true, formula: 'level',
                     formula_ast: { 'type' => 'var', 'name' => 'level' },
                     weight: 10, show: false }
          )
        end

        it 'computes a non-null levelContribution from the student level_number' do
          get :index, params: { course_id: course.id }, format: :json
          data = JSON.parse(response.body)
          student_data = data['students'].find { |s| s['id'] == student_cu.user_id }
          expect(student_data).not_to be_nil
          # 500 EXP places the student in level 1 (threshold 100); formula 'level' → 1.0.
          expect(student_data['level']).to eq(1)
          expect(student_data['levelContribution']).not_to be_nil
          expect(student_data['levelContribution'].to_f).to be_within(0.001).of(1.0)
        end
      end

      context 'with a clamping level config and an out-of-range student' do
        let(:manager) { create(:course_manager, course: course) }
        let!(:level1) { create(:course_level, course: course, experience_points_threshold: 100) }
        let!(:student_cu) { create(:course_student, course: course) }
        let!(:exp_record) do
          create(:course_experience_points_record, course_user: student_cu, points_awarded: 500)
        end

        before do
          gradebook_settings = Course::Settings::GradebookComponent.new(
            double(current_course: course, key: Course::GradebookComponent.key)
          )
          gradebook_settings.weighted_view_enabled = true
          course.save!
          controller_sign_in(controller, manager.user)
          # formula 'level * 5', weight 3, clamp on: level 1 -> raw 5 -> clamped 3.
          Course::Gradebook::LevelConfig.upsert_for(
            course: course,
            attrs: { enabled: true, formula: 'level * 5',
                     formula_ast: { 'type' => 'binop', 'op' => '*',
                                    'left' => { 'type' => 'var', 'name' => 'level' },
                                    'right' => { 'type' => 'num', 'value' => 5 } },
                     weight: 3, show: false, clamp: true }
          )
        end

        it 'serializes the clamped per-student contribution' do
          get :index, params: { course_id: course.id }, format: :json
          data = JSON.parse(response.body)
          student_data = data['students'].find { |s| s['id'] == student_cu.user_id }
          expect(student_data['levelContribution'].to_f).to be_within(0.001).of(3.0)
          expect(data['levelContribution']).to include('clamp' => true)
        end
      end

      context 'when a student has an external ID' do
        let!(:student) { create(:course_student, course: course, external_id: 'EXT-123') }
        before { controller_sign_in(controller, manager.user) }

        it 'returns the external ID in the students array' do
          subject
          data = JSON.parse(response.body)
          student_data = data['students'].find { |s| s['id'] == student.user_id }
          expect(student_data).not_to be_nil
          expect(student_data['externalId']).to eq('EXT-123')
        end
      end

      context 'when the course has an external assessment' do
        render_views
        let(:manager) { create(:course_manager, course: course) }
        let(:gb_student) { create(:course_student, course: course) }
        let!(:external) do
          create(:course_external_assessment, course: course, title: 'Midterm', maximum_grade: 50)
        end
        let!(:external_grade) do
          create(:course_external_assessment_grade,
                 external_assessment: external, course_user: gb_student, grade: 41)
        end
        before { controller_sign_in(controller, manager.user) }

        it 'merges the external into assessments with a negative id and external flag' do
          subject
          data = JSON.parse(response.body)
          ext_row = data['assessments'].find { |a| a['id'] == -external.id }
          expect(ext_row).to be_present
          expect(ext_row['title']).to eq('Midterm')
          expect(ext_row['external']).to be(true)
          expect(ext_row['maxGrade']).to eq(50.0)
          expect(ext_row['tabId']).to eq(external.synthetic_tab_id)
        end

        it 'merges the external grade into submissions with a negative assessmentId' do
          subject
          data = JSON.parse(response.body)
          sub = data['submissions'].find { |s| s['assessmentId'] == -external.id }
          expect(sub).to be_present
          expect(sub['studentId']).to eq(gb_student.user_id)
          expect(sub['grade']).to eq(41.0)
        end

        it 'emits a synthetic External Assessments category' do
          subject
          data = JSON.parse(response.body)
          cat = data['categories'].find { |c| c['id'] == Course::ExternalAssessment::SYNTHETIC_CATEGORY_ID }
          expect(cat).to be_present
          expect(cat['title']).to eq('External Assessments')
        end

        it 'emits a synthetic tab with negative id under the synthetic category' do
          subject
          data = JSON.parse(response.body)
          tab = data['tabs'].find { |t| t['id'] == external.synthetic_tab_id }
          expect(tab).to be_present
          expect(tab['categoryId']).to eq(Course::ExternalAssessment::SYNTHETIC_CATEGORY_ID)
        end

        it 'creates no real tab or category for the external' do
          tab_count_before = course.assessment_tabs.count
          cat_count_before = course.assessment_categories.count
          subject
          expect(course.assessment_tabs.count).to eq(tab_count_before)
          expect(course.assessment_categories.count).to eq(cat_count_before)
          expect(course.assessment_categories.where(title: 'External Assessments')).to be_empty
        end
      end
    end

    describe 'POST #grades' do
      render_views

      let(:tab) { course.assessment_categories.first.tabs.first }
      let!(:assessment) do
        create(:course_assessment_assessment, :published_with_mcq_question, course: course, tab: tab)
      end

      # Creates a graded submission to `on` by `course_user`, whose current answers carry `grade`.
      def grade!(course_user, grade: 5.0, on: assessment)
        submission = create(:course_assessment_submission, :graded, assessment: on, creator: course_user.user)
        submission.answers.update_all(grade: grade, current_answer: true)
        submission
      end

      def request_grades(student_ids)
        post :grades, params: { course_id: course.id, studentIds: student_ids }, as: :json
      end

      def grade_rows
        response.parsed_body['submissions']
      end

      context 'when a manager requests grades' do
        let(:manager) { create(:course_manager, course: course) }
        let(:student) { create(:course_student, course: course) }

        before { controller_sign_in(controller, manager.user) }

        it "returns each requested student's grade with its submission id" do
          submission = grade!(student)
          request_grades([student.user_id])
          expect(response).to have_http_status(:ok)
          expect(grade_rows).to contain_exactly(
            'submissionId' => submission.id, 'studentId' => student.user_id,
            'assessmentId' => assessment.id, 'grade' => 5.0
          )
        end

        it 'returns only the requested students' do
          other = create(:course_student, course: course)
          grade!(student)
          grade!(other)
          request_grades([student.user_id])
          expect(grade_rows.map { |row| row['studentId'] }).to eq([student.user_id])
        end

        it "returns any course user's grades, staff and phantom students included" do
          ta = create(:course_teaching_assistant, course: course)
          phantom = create(:course_student, :phantom, course: course)
          grade!(ta)
          grade!(phantom)
          request_grades([ta.user_id, phantom.user_id])
          expect(grade_rows.map { |row| row['studentId'] }).to contain_exactly(ta.user_id, phantom.user_id)
        end

        # A submission needs its creator to be a course user, so an outsider can't hold a grade here
        # to leak; assert the filter on what reaches the grade query instead.
        it 'queries grades only for users of this course' do
          other_course_user = create(:course_student, course: create(:course))
          allow(Course::Assessment::Submission).to receive(:grade_summary).and_call_original
          request_grades([student.user_id, other_course_user.user_id, create(:user).id])
          expect(response).to have_http_status(:ok)
          expect(Course::Assessment::Submission).to have_received(:grade_summary).
            with(student_ids: [student.user_id], assessment_ids: [assessment.id])
        end

        it 'leaves out grades for unpublished assessments, as index leaves out their columns' do
          unpublished = create(:course_assessment_assessment, :with_mcq_question, course: course, tab: tab)
          grade!(student)
          grade!(student, on: unpublished)
          request_grades([student.user_id])
          expect(grade_rows.map { |row| row['assessmentId'] }).to eq([assessment.id])
        end

        it 'returns grade 0, not null, when every answer scored 0' do
          grade!(student, grade: 0.0)
          request_grades([student.user_id])
          expect(grade_rows.first['grade']).to eq(0.0)
        end

        it 'returns a null grade, not 0, when the answers are ungraded' do
          grade!(student, grade: nil)
          request_grades([student.user_id])
          expect(grade_rows.first['grade']).to be_nil
        end

        it 'returns no grades when no ids are sent' do
          grade!(student)
          request_grades([])
          expect(response).to have_http_status(:ok)
          expect(grade_rows).to eq([])
        end

        # Export and larger pages ask for many students at once, so there is no per-request cap.
        it "takes a whole class's ids in one request" do
          grade!(student)
          ids = (1..2000).to_a << student.user_id
          request_grades(ids)
          expect(response).to have_http_status(:ok)
          expect(grade_rows.map { |row| row['studentId'] }).to eq([student.user_id])
        end
      end

      context 'when a teaching assistant requests grades' do
        let(:ta) { create(:course_teaching_assistant, course: course) }
        before { controller_sign_in(controller, ta.user) }

        it { expect { request_grades([]) }.to raise_error(CanCan::AccessDenied) }
      end

      context 'when a student requests grades' do
        let(:student) { create(:course_student, course: course) }
        before { controller_sign_in(controller, student.user) }

        it { expect { request_grades([student.user_id]) }.to raise_error(CanCan::AccessDenied) }
      end
    end

    describe 'GET #index with externals' do
      render_views
      let!(:course) { create(:course) }
      let!(:external) do
        Course::ExternalAssessment.create_for_course!(course: course, title: 'Midterm',
                                                      maximum_grade: 50.0, weight: 40)
      end
      let(:manager) { create(:course_manager, course: course) }

      before do
        ctx = Struct.new(:current_course, :key).new(course, Course::GradebookComponent.key)
        Course::Settings::GradebookComponent.new(ctx).weighted_view_enabled = true
        course.save!
        controller_sign_in(controller, manager.user)
      end

      subject(:body) do
        get(:index, params: { course_id: course }, format: :json)
        JSON.parse(response.body)
      end

      it 'emits a synthetic External Assessments category' do
        cat = body['categories'].find { |c| c['id'] == Course::ExternalAssessment::SYNTHETIC_CATEGORY_ID }
        expect(cat['title']).to eq('External Assessments')
      end

      it 'emits one synthetic tab per external carrying its weight' do
        tab = body['tabs'].find { |t| t['id'] == -external.id }
        expect(tab['categoryId']).to eq(Course::ExternalAssessment::SYNTHETIC_CATEGORY_ID)
        expect(tab['gradebookWeight']).to eq(40.0)
        expect(tab['weightMode']).to eq('equal')
      end

      it 'emits the external as a negative-id leaf under its synthetic tab' do
        leaf = body['assessments'].find { |a| a['id'] == -external.id }
        expect(leaf['external']).to be(true)
        expect(leaf['tabId']).to eq(-external.id)
      end

      it 'creates no real tab or category for the external' do
        tab_count_before = course.assessment_tabs.count
        cat_count_before = course.assessment_categories.count
        body
        expect(course.assessment_tabs.count).to eq(tab_count_before)
        expect(course.assessment_categories.count).to eq(cat_count_before)
        expect(course.assessment_categories.where(title: 'External Assessments')).to be_empty
      end
    end

    describe 'PATCH update_weights' do
      render_views

      let(:manager) { create(:course_manager, course: course) }
      let(:ta) { create(:course_teaching_assistant, course: course) }
      let(:student) { create(:course_student, course: course) }
      let(:category) { create(:course_assessment_category, course: course) }
      let!(:tab1) { create(:course_assessment_tab, category: category) }
      let!(:tab2) { create(:course_assessment_tab, category: category) }
      def weight_for(tab)
        Course::Gradebook::TabContribution.find_by(tab_id: tab.id)&.weight
      end

      let(:valid_payload) do
        { weights: [{ tabId: tab1.id, weight: 60 }, { tabId: tab2.id, weight: 40 }] }
      end

      context 'as manager' do
        before { controller_sign_in(controller, manager.user) }

        it 'updates and returns 200' do
          patch :update_weights, params: { course_id: course.id, **valid_payload }, format: :json
          expect(response).to have_http_status(:ok)
          expect(weight_for(tab1)).to eq(60)
          expect(weight_for(tab2)).to eq(40)
        end

        it 'accepts sum < 100' do
          patch :update_weights,
                params: { course_id: course.id, weights: [tabId: tab1.id, weight: 30] },
                format: :json
          expect(response).to have_http_status(:ok)
        end

        it 'accepts sum > 100' do
          patch :update_weights,
                params: { course_id: course.id,
                          weights: [{ tabId: tab1.id, weight: 70 }, { tabId: tab2.id, weight: 70 }] },
                format: :json
          expect(response).to have_http_status(:ok)
        end

        it 'returns capTotal, persists it, and leaves it untouched when later omitted' do
          patch :update_weights,
                params: { course_id: course.id, weights: [], capTotal: true },
                format: :json
          expect(response).to have_http_status(:ok)
          expect(response.parsed_body['capTotal']).to eq(true)

          # A later save that omits capTotal must not reset the persisted flag.
          patch :update_weights, params: { course_id: course.id, **valid_payload }, format: :json
          expect(response.parsed_body['capTotal']).to eq(true)
        end

        it 'coerces a null capTotal to false rather than persisting nil' do
          patch :update_weights,
                params: { course_id: course.id, weights: [], capTotal: nil },
                format: :json
          expect(response).to have_http_status(:ok)
          expect(response.parsed_body['capTotal']).to eq(false)
        end

        it 'rejects negative with 422 and no partial write' do
          create(:course_gradebook_tab_contribution, tab: tab1, course: course, weight: 10)
          patch :update_weights,
                params: { course_id: course.id,
                          weights: [{ tabId: tab1.id, weight: 50 }, { tabId: tab2.id, weight: -1 }] },
                format: :json
          expect(response).to have_http_status(:unprocessable_content)
          expect(weight_for(tab1)).to eq(10)
        end

        it 'rejects a non-numeric weight with 422 and no partial write' do
          create(:course_gradebook_tab_contribution, tab: tab1, course: course, weight: 10)
          patch :update_weights,
                params: { course_id: course.id,
                          weights: [{ tabId: tab1.id, weight: 50 }, { tabId: tab2.id, weight: 'abc' }] },
                format: :json
          expect(response).to have_http_status(:unprocessable_content)
          expect(weight_for(tab1)).to eq(10)
        end

        it 'rolls back tab weights when the enabled level formula is invalid' do
          create(:course_gradebook_tab_contribution, tab: tab1, course: course, weight: 10)
          patch :update_weights, params: {
            course_id: course.id,
            weights: [tabId: tab1.id, weight: 50],
            levelContribution: { enabled: true, formula: '', weight: 5 }
          }, as: :json
          expect(response).to have_http_status(:unprocessable_content)
          expect(weight_for(tab1)).to eq(10)
        end

        it 'rejects >100 with 422' do
          patch :update_weights,
                params: { course_id: course.id, weights: [tabId: tab1.id, weight: 101] },
                format: :json
          expect(response).to have_http_status(:unprocessable_content)
        end

        it 'rejects foreign tab id with 422' do
          other_course = create(:course)
          other_tab = create(:course_assessment_tab,
                             category: create(:course_assessment_category, course: other_course))
          patch :update_weights,
                params: { course_id: course.id, weights: [tabId: other_tab.id, weight: 50] },
                format: :json
          expect(response).to have_http_status(:unprocessable_content)
        end

        it 'treats an omitted weights param as a no-op rather than a 500' do
          patch :update_weights, params: { course_id: course.id }, format: :json
          expect(response).to have_http_status(:ok)
          expect(Course::Gradebook::TabContribution.where(course: course)).to be_empty
        end

        it 'rounds the weight to 2dp so it matches the stored DECIMAL(5,2)' do
          patch :update_weights,
                params: { course_id: course.id, weights: [tabId: tab1.id, weight: 33.333] },
                format: :json
          expect(response).to have_http_status(:ok)
          expect(weight_for(tab1)).to eq(33.33)
        end

        it 'persists an enabled levelContribution' do
          patch :update_weights, params: {
            course_id: course.id,
            weights: [],
            levelContribution: {
              enabled: true, formula: 'min(level, 30) * 0.05', weight: 8, show: true,
              formulaAst: {
                type: 'binop', op: '*',
                left: { type: 'call2', fn: 'min',
                        a: { type: 'var', name: 'level' },
                        b: { type: 'num', value: 30 } },
                right: { type: 'num', value: 0.05 }
              }
            }
          }, as: :json
          expect(response).to have_http_status(:ok)
          config = course.reload.gradebook_level_config
          expect(config.enabled).to eq(true)
          expect(config.formula).to eq('min(level, 30) * 0.05')
          expect(config.weight).to eq(8)
        end

        it 'persists the clamp flag sent in the levelContribution payload' do
          patch :update_weights, params: {
            course_id: course.id,
            weights: [],
            levelContribution: {
              enabled: true, formula: 'level', weight: 8, show: false, clamp: false,
              formulaAst: { type: 'var', name: 'level' }
            }
          }, as: :json
          expect(response).to have_http_status(:ok)
          expect(course.reload.gradebook_level_config.clamp).to eq(false)
        end

        it 'rejects an enabled levelContribution with a blank formula (422)' do
          patch :update_weights, params: {
            course_id: course.id, weights: [],
            levelContribution: { enabled: true, formula: '', weight: 8, show: false }
          }, format: :json
          expect(response).to have_http_status(:unprocessable_content)
          expect(course.reload.gradebook_level_config).to be_nil
        end

        it 'leaves the config untouched when no levelContribution is sent' do
          patch :update_weights, params: { course_id: course.id, **valid_payload }, format: :json
          expect(response).to have_http_status(:ok)
          expect(course.reload.gradebook_level_config).to be_nil
        end

        it 'rejects a tampered formulaAst with 422' do
          patch :update_weights, params: {
            course_id: course.id,
            weights: [],
            levelContribution: {
              enabled: true,
              formula: 'level',
              formulaAst: { type: 'evil', payload: 'x' },
              weight: 5,
              show: false
            }
          }, format: :json
          expect(response).to have_http_status(:unprocessable_content)
        end

        it 'persists an external weight to ExternalContribution via its negative tab id' do
          external = create(:course_external_assessment, course: course, title: 'Midterm', maximum_grade: 100)
          patch :update_weights,
                params: { course_id: course.id, weights: [tabId: external.synthetic_tab_id, weight: 35] },
                format: :json
          expect(response).to have_http_status(:ok)
          expect(Course::Gradebook::ExternalContribution.find_by(external_assessment_id: external.id).weight).
            to eq(35)
        end

        it 'persists native and external weights together atomically' do
          external = create(:course_external_assessment, course: course, title: 'Final', maximum_grade: 100)
          patch :update_weights,
                params: { course_id: course.id,
                          weights: [{ tabId: tab1.id, weight: 70 },
                                    { tabId: external.synthetic_tab_id, weight: 30 }] },
                format: :json
          expect(response).to have_http_status(:ok)
          expect(Course::Gradebook::TabContribution.find_by(tab_id: tab1.id).weight).to eq(70)
          expect(Course::Gradebook::ExternalContribution.find_by(external_assessment_id: external.id).weight).
            to eq(30)
        end
      end

      context 'as TA' do
        before { controller_sign_in(controller, ta.user) }
        it 'is denied' do
          expect do
            patch :update_weights, params: { course_id: course.id, **valid_payload }, format: :json
          end.to raise_error(CanCan::AccessDenied)
        end
      end

      context 'as student' do
        before { controller_sign_in(controller, student.user) }
        it 'is denied' do
          expect do
            patch :update_weights, params: { course_id: course.id, **valid_payload }, format: :json
          end.to raise_error(CanCan::AccessDenied)
        end
      end

      context 'when setting is disabled' do
        before { controller_sign_in(controller, manager.user) }

        it 'still allows update (storage independent of display)' do
          patch :update_weights, params: { course_id: course.id, **valid_payload }, format: :json
          expect(response).to have_http_status(:ok)
          expect(weight_for(tab1)).to eq(60)
        end
      end

      describe '#update_weights keepHighest' do
        render_views

        let(:category2) { create(:course_assessment_category, course: course) }
        let(:tab) { create(:course_assessment_tab, category: category2) }

        before { controller_sign_in(controller, manager.user) }

        it 'persists keepHighest' do
          post :update_weights, as: :json, params: {
            course_id: course.id,
            weights: [{ tabId: tab.id, weight: '50', weightMode: 'equal', keepHighest: 2 }]
          }
          expect(response).to have_http_status(:ok)
          expect(Course::Gradebook::TabContribution.find_by(tab_id: tab.id).keep_highest).to eq(2)
        end
      end

      describe '#update_weights with modes' do
        render_views

        let(:category) { create(:course_assessment_category, course: course) }
        let(:tab) { create(:course_assessment_tab, category: category) }
        let!(:a1) { create(:assessment, course: course, tab: tab) }
        let!(:a2) { create(:assessment, course: course, tab: tab) }

        before { controller_sign_in(controller, manager.user) }

        it 'persists custom mode + assessment weights' do
          patch :update_weights, as: :json, params: {
            course_id: course.id,
            weights: [
              tabId: tab.id, weight: '50', weightMode: 'custom',
              assessmentWeights: [
                { assessmentId: a1.id, weight: '30' },
                { assessmentId: a2.id, weight: '20' }
              ]
            ]
          }
          expect(response).to have_http_status(:ok)
          expect(Course::Gradebook::TabContribution.find_by(tab_id: tab.id).weight_mode).to eq('custom')
          expect(a1.reload.gradebook_assessment_contribution.weight).to eq(30.0)
          expect(a2.reload.gradebook_assessment_contribution.weight).to eq(20.0)
        end

        it 'returns 422 when custom weights do not sum to the tab total' do
          patch :update_weights, as: :json, params: {
            course_id: course.id,
            weights: [
              tabId: tab.id, weight: '50', weightMode: 'custom',
              assessmentWeights: [assessmentId: a1.id, weight: '10']
            ]
          }
          expect(response).to have_http_status(:unprocessable_content)
        end

        it 'persists per-assessment exclusion in equal mode' do
          patch :update_weights, as: :json, params: {
            course_id: course.id,
            weights: [
              tabId: tab.id, weight: '50', weightMode: 'equal',
              excludedAssessmentIds: [a1.id]
            ]
          }
          expect(response).to have_http_status(:ok)
          expect(a1.reload.gradebook_assessment_contribution.excluded).to eq(true)
          expect(a2.reload.gradebook_assessment_contribution.excluded).to eq(false)
        end
      end

      # The client replaces its gradebook state with this response, so it must carry what was
      # just saved, as index would render it.
      describe 'the response' do
        render_views

        let(:category) { create(:course_assessment_category, course: course) }
        let(:tab) { create(:course_assessment_tab, category: category) }
        let!(:a1) { create(:course_assessment_assessment, :published_with_mcq_question, course: course, tab: tab) }
        let!(:a2) { create(:course_assessment_assessment, :published_with_mcq_question, course: course, tab: tab) }
        let!(:level1) { create(:course_level, course: course, experience_points_threshold: 100) }
        let!(:student_cu) { create(:course_student, course: course) }
        let!(:exp_record) do
          create(:course_experience_points_record, course_user: student_cu, points_awarded: 500)
        end

        before do
          ctx = Struct.new(:current_course, :key).new(course, Course::GradebookComponent.key)
          Course::Settings::GradebookComponent.new(ctx).weighted_view_enabled = true
          course.save!
          # Formula 'level': the student at level 1 contributes 1.
          Course::Gradebook::LevelConfig.upsert_for(
            course: course,
            attrs: { enabled: true, formula: 'level', formula_ast: { 'type' => 'var', 'name' => 'level' },
                     weight: 10, show: false }
          )
          controller_sign_in(controller, manager.user)
        end

        it 'is the index payload with the saved weights and capTotal' do
          patch :update_weights, as: :json, params: {
            course_id: course.id,
            weights: [
              tabId: tab.id, weight: 50, weightMode: 'custom',
              assessmentWeights: [{ assessmentId: a1.id, weight: 30 }, { assessmentId: a2.id, weight: 20 }]
            ],
            capTotal: true
          }
          expect(response).to have_http_status(:ok)
          body = response.parsed_body
          expect(body.keys).to include('categories', 'tabs', 'assessments', 'students', 'submissions')
          expect(body['tabs'].find { |t| t['id'] == tab.id }).
            to include('gradebookWeight' => 50.0, 'weightMode' => 'custom')
          expect(body['assessments'].to_h { |a| [a['id'], a['gradebookWeight']] }).
            to include(a1.id => 30.0, a2.id => 20.0)
          expect(body['capTotal']).to eq(true)
        end

        it "carries each student's level contribution under the newly saved formula" do
          patch :update_weights, as: :json, params: {
            course_id: course.id,
            weights: [],
            levelContribution: {
              enabled: true, formula: 'level * 5', weight: 3, show: false, clamp: true,
              formulaAst: { type: 'binop', op: '*',
                            left: { type: 'var', name: 'level' },
                            right: { type: 'num', value: 5 } }
            }
          }
          expect(response).to have_http_status(:ok)
          body = response.parsed_body
          expect(body['levelContribution']).
            to include('enabled' => true, 'formula' => 'level * 5', 'weight' => 3.0, 'clamp' => true)
          # Level 1 under the new formula is 5, clamped to the weight of 3. The old formula gives 1.
          student_json = body['students'].find { |s| s['id'] == student_cu.user_id }
          expect(student_json['levelContribution']).to eq(3.0)
        end
      end
    end

    describe 'GET index — weighted view fields' do
      render_views
      let(:manager) { create(:course_manager, course: course) }
      let(:ta) { create(:course_teaching_assistant, course: course) }
      let(:category) { create(:course_assessment_category, course: course) }
      let!(:tab) { create(:course_assessment_tab, category: category) }
      let!(:contribution) { create(:course_gradebook_tab_contribution, tab: tab, course: course, weight: 30) }
      let!(:assessment) do
        create(:course_assessment_assessment, :published_with_mcq_question,
               course: course, tab: tab)
      end

      context 'when setting is disabled (default)' do
        before { controller_sign_in(controller, manager.user) }

        it 'returns weightedViewEnabled false and omits gradebookWeight per tab' do
          get :index, params: { course_id: course.id }, format: :json
          body = JSON.parse(response.body)
          expect(body['weightedViewEnabled']).to eq(false)
          tab_json = body['tabs'].find { |t| t['id'] == tab.id }
          expect(tab_json).not_to have_key('gradebookWeight')
        end
      end

      context 'when setting is enabled' do
        before do
          ctx = Struct.new(:current_course, :key).new(course, Course::GradebookComponent.key)
          Course::Settings::GradebookComponent.new(ctx).weighted_view_enabled = true
          course.save!
        end

        it 'includes weightedViewEnabled true and gradebookWeight per tab for manager' do
          controller_sign_in(controller, manager.user)
          get :index, params: { course_id: course.id }, format: :json
          body = JSON.parse(response.body)
          expect(body['weightedViewEnabled']).to eq(true)
          expect(body['canManageWeights']).to eq(true)
          tab_json = body['tabs'].find { |t| t['id'] == tab.id }
          expect(tab_json['gradebookWeight']).to eq(30)
        end

        it 'serializes weightMode on tabs and gradebookWeight on assessments when weighted view is enabled' do
          controller_sign_in(controller, manager.user)
          get :index, params: { course_id: course.id }, format: :json
          body = JSON.parse(response.body)
          tab_json = body['tabs'].find { |t| t['id'] == tab.id }
          expect(tab_json).to have_key('weightMode')
          expect(body['assessments'].first).to have_key('gradebookWeight')
        end

        it 'serializes gradebookExcluded on assessments when weighted view is enabled' do
          controller_sign_in(controller, manager.user)
          get :index, params: { course_id: course.id }, format: :json
          body = JSON.parse(response.body)
          expect(body['assessments'].first).to have_key('gradebookExcluded')
          expect(body['assessments'].first['gradebookExcluded']).to eq(false)
        end

        it 'includes keepHighest in the weighted tabs response' do
          contribution.update!(keep_highest: 3)
          controller_sign_in(controller, manager.user)
          get :index, params: { course_id: course.id }, format: :json
          body = JSON.parse(response.body)
          tab_json = body['tabs'].find { |t| t['id'] == tab.id }
          expect(tab_json).to have_key('keepHighest')
          expect(tab_json['keepHighest']).to eq(3)
        end
      end
    end

    describe 'GET index — default weights' do
      render_views

      let(:manager) { create(:course_manager, course: course) }
      let(:category) { create(:course_assessment_category, course: course) }
      let(:tab1) { create(:course_assessment_tab, category: category) }
      let(:tab2) { create(:course_assessment_tab, category: category) }
      let!(:assessment1) do
        create(:course_assessment_assessment, :published_with_mcq_question, course: course, tab: tab1)
      end
      let!(:assessment2) do
        create(:course_assessment_assessment, :published_with_mcq_question, course: course, tab: tab2)
      end
      let!(:external) { create(:course_external_assessment, course: course, title: 'Final', maximum_grade: 100) }

      def tab_json(body, id)
        body['tabs'].find { |t| t['id'] == id }
      end

      context 'when the weighted view is enabled' do
        before do
          ctx = Struct.new(:current_course, :key).new(course, Course::GradebookComponent.key)
          Course::Settings::GradebookComponent.new(ctx).weighted_view_enabled = true
          course.save!
          controller_sign_in(controller, manager.user)
        end

        it 'splits 100 equally across every tab while no weight is saved, the last tab taking the remainder' do
          get :index, params: { course_id: course.id }, format: :json
          body = response.parsed_body
          expect(body['usingDefaultWeights']).to eq(true)
          expect(tab_json(body, tab1.id)['gradebookWeight']).to eq(33.33)
          expect(tab_json(body, tab2.id)['gradebookWeight']).to eq(33.33)
          # External tabs are rendered after the assessment tabs, so the external takes the remainder.
          expect(tab_json(body, external.synthetic_tab_id)['gradebookWeight']).to eq(33.34)
        end

        it 'keeps a saved weight mode on a tab that receives a default weight' do
          create(:course_gradebook_tab_contribution, tab: tab1, course: course, weight: 0, weight_mode: :custom)
          get :index, params: { course_id: course.id }, format: :json
          body = response.parsed_body
          expect(body['usingDefaultWeights']).to eq(true)
          expect(tab_json(body, tab1.id)).to include('gradebookWeight' => 33.33, 'weightMode' => 'custom')
        end

        it 'returns the saved weights once any tab has a weight' do
          create(:course_gradebook_tab_contribution, tab: tab1, course: course, weight: 40)
          get :index, params: { course_id: course.id }, format: :json
          body = response.parsed_body
          expect(body['usingDefaultWeights']).to eq(false)
          expect(tab_json(body, tab1.id)['gradebookWeight']).to eq(40.0)
          expect(tab_json(body, tab2.id)['gradebookWeight']).to eq(0.0)
          expect(tab_json(body, external.synthetic_tab_id)['gradebookWeight']).to eq(0.0)
        end
      end

      context 'when the weighted view is disabled' do
        before { controller_sign_in(controller, manager.user) }

        it 'reports no default weights and renders no weights' do
          get :index, params: { course_id: course.id }, format: :json
          body = response.parsed_body
          expect(body['usingDefaultWeights']).to eq(false)
          expect(tab_json(body, tab1.id)).not_to have_key('gradebookWeight')
        end
      end
    end

    describe 'external assessment ordering' do
      render_views
      let(:manager) { create(:course_manager, course: course) }

      it 'serializes externals in position order, not creation order' do
        first = create(:course_external_assessment, course: course, title: 'Zeta')
        second = create(:course_external_assessment, course: course, title: 'Alpha')
        # Make Alpha come first by position.
        Course::ExternalAssessment.reorder!(course: course, ordered_ids: [second.id, first.id])

        controller_sign_in(controller, manager.user)
        get :index, params: { course_id: course.id, format: :json }

        body = JSON.parse(response.body)
        external_titles = body['tabs'].
                          select { |t| t['categoryId'] == Course::ExternalAssessment::SYNTHETIC_CATEGORY_ID }.
                          map { |t| t['title'] }
        expect(external_titles).to eq(%w[Alpha Zeta])
      end
    end
  end
end
