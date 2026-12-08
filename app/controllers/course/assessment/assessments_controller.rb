# frozen_string_literal: true
class Course::Assessment::AssessmentsController < Course::Assessment::Controller # rubocop:disable Metrics/ClassLength
  include Course::Assessment::AssessmentsHelper
  include Course::KoditsuWorkspaceConcern
  include Course::Assessment::KoditsuAssessmentConcern
  include Course::Assessment::Question::KoditsuQuestionConcern
  include Course::Assessment::KoditsuAssessmentInvitationConcern

  before_action :load_submissions, only: [:show]
  after_action :create_koditsu_invitation_job, only: [:update]
  after_action :create_fetch_koditsu_submissions_job, only: [:update]

  include Course::Assessment::MonitoringConcern
  include Course::Statistics::CountsConcern

  before_action :load_question_duplication_data, only: [:show, :reorder]

  def index
    @assessments = @assessments.ordered_by_date_and_title.with_submissions_by(current_user)

    load_assessment_submission_counts if !@assessments.empty? && can?(:manage, @assessments.first)

    @items_hash = @course.lesson_plan_items.where(actable_id: @assessments.pluck(:id),
                                                  actable_type: Course::Assessment.name).
                  preload(actable: :conditions).
                  with_reference_times_for(current_course_user, current_course).
                  with_personal_times_for(current_course_user).
                  to_h do |item|
      [item.actable_id, item]
    end

    @conditional_service = Course::Assessment::AchievementPreloadService.new(@assessments)
    @marketplace_container = current_course.preview? && can?(:manage, :all)
    @marketplace_versions = marketplace_version_labels if @marketplace_container
  end

  def show
    @assessment_time = @assessment.time_for(current_course_user)
    return render 'authenticate' unless can_access_assessment?

    @question_assessments = @assessment.question_assessments.with_question_actables
    @assessment_conditions = @assessment.assessment_conditions.includes({ conditional: :actable })
    @questions = @assessment.questions.includes({ actable: :test_cases })
    @marketplace_update = Course::Assessment::Marketplace::Adoption.update_notice_for(@assessment.id)
    # Same gate and same labels as the index: opening a container row must not lose the identity the
    # row carried, since every snapshot and working copy there shares one title and one tab.
    @marketplace_version = marketplace_version_label if current_course.preview? && can?(:manage, :all)

    @requirements = @assessment.specific_conditions.map do |condition|
      {
        title: condition.title,
        satisfied: current_course_user.present? ? condition.satisfied_by?(current_course_user) : nil
      }.compact
    end
  end

  def new
  end

  def create
    return render_koditsu_v1_retired if koditsu_v1_mode_change?

    # Randomized Assessment is temporarily hidden (PR#5406)
    # @assessment.update_randomization(randomization_params)

    ActiveRecord::Base.transaction do
      @assessment.save!
      upsert_monitoring! if can_manage_monitor?

      flag_assessment_not_synced_with_koditsu

      render json: { id: @assessment.id }
    end
  rescue StandardError
    render json: { errors: @assessment.errors }, status: :bad_request
  end

  def edit
    @assessment.description = helpers.sanitize_ckeditor_rich_text(@assessment.description)
    @programming_questions = @assessment.programming_questions

    @programming_qns_invalid_for_koditsu = @programming_questions.reject do |question|
      question.language.koditsu_whitelisted?
    end
  end

  def update
    return render_koditsu_v1_retired if koditsu_v1_mode_change?

    @assessment.update_mode(autograded_params)

    # Randomized Assessment is temporarily hidden (PR#5406)
    # @assessment.update_randomization(randomization_params)

    ActiveRecord::Base.transaction do
      @assessment.update!(assessment_params)
      upsert_monitoring! if can_manage_monitor?

      flag_assessment_not_synced_with_koditsu

      head :ok
    end
  rescue StandardError
    render json: { errors: @assessment.errors }, status: :bad_request
  end

  def destroy
    if @assessment.destroy
      render json: {
        redirect: course_assessments_path(current_course,
                                          category: @assessment.tab.category_id,
                                          tab: @assessment.tab_id)
      }
    else
      render json: { errors: @assessment.errors.full_messages.to_sentence }, status: :bad_request
    end
  end

  def sync_with_koditsu
    # A v1-linked course's IDs have been retired, so syncing would create its Koditsu objects afresh in v2.
    return render_koditsu_v1_retired if current_course.koditsu_v1_linked?

    is_course_koditsu_enabled = current_course.component_enabled?(Course::KoditsuPlatformComponent)
    is_koditsu_enabled = is_course_koditsu_enabled && @assessment.is_koditsu_enabled

    return head(:bad_request) unless is_koditsu_enabled

    setup_koditsu_workspace unless current_course.koditsu_workspace_id

    is_new_assessment = !@assessment.koditsu_assessment_id

    success = @assessment.class.transaction do
      create_or_update_assessment_in_koditsu

      if is_new_assessment
        create_koditsu_invitation_job
        create_fetch_koditsu_submissions_job
      end

      @assessment.questions.each do |question|
        next if question.is_synced_with_koditsu

        @question = question
        @programming_question = question.specific

        create_or_edit_question_in_koditsu
      end

      arrange_questions_in_assessment_in_koditsu

      true
    end

    if success
      head :ok
    else
      head :bad_request
    end
  end

  def invite_to_koditsu
    return render_koditsu_v1_retired if current_course.koditsu_v1_linked?
    return head(:bad_request) unless koditsu_invitable?

    status, response = send_invitation_for_koditsu_assessment(@assessment, selected_koditsu_invitees)

    return head(:bad_request) unless [201, 207].include?(status)

    if all_invitation_successful?(response)
      head :ok
    else
      head :bad_request
    end
  end

  # The students that staff choose from when inviting users to this Koditsu assessment.
  def koditsu_invitees
    authorize!(:invite_to_koditsu, @assessment)
    return render_koditsu_v1_retired if current_course.koditsu_v1_linked?
    return head(:bad_request) unless koditsu_invitable?

    @students = current_course.course_users.students.includes(:groups, user: :emails).order_alphabetically
  end

  # Reorder questions for an assessment
  def reorder
    unless valid_ordering?(question_order_ids)
      return render json: {
        errors: I18n.t('course.assessment.assessments.invalid_questions_order')
      }, status: :bad_request
    end

    Course::QuestionAssessment.transaction do
      question_order_ids.each_with_index do |id, index|
        question_assessments_hash[id].update!(weight: index)
      end
    end

    head :ok
  rescue StandardError
    head :bad_request
  end

  def authenticate
    if assessment_not_started(@assessment.time_for(current_course_user)) ||
       authentication_service.authenticate(params.require(:assessment).permit(:password)[:password])
      render json: { redirectUrl: course_assessment_path(current_course, @assessment) }
    else
      render json: { errors: @assessment.errors }, status: :bad_request
    end
  end

  def remind
    authorize!(:manage, @assessment)
    return head :bad_request unless Course.valid_course_user_type?(params[:course_users])

    Course::Assessment::ReminderService.
      send_closing_reminder(@assessment, student_course_users.pluck(:id), include_unsubscribed: true)
    head :ok
  end

  # Fetch the count of all automated feedback in this assessment's submissions.
  # Currently all this feedback is in file annotations,
  # if more feedback types are added this function should be extended.
  def auto_feedback_count
    authorize!(:manage, @assessment)

    render json: {
      count: draft_file_annotation_posts(student_course_users).count
    }, status: :ok
  end

  # Publish all automated feedback in this assessment's submissions.
  def publish_auto_feedback
    authorize!(:manage, @assessment)

    ActiveRecord::Base.transaction do
      posts = draft_file_annotation_posts(student_course_users)
      # Important to update codaveri feedback first, so the result set of posts query doesn't change
      Course::Discussion::Post::CodaveriFeedback.
        where(post_id: posts.ids).
        update_all(status: :accepted, rating: params[:rating])
      posts.update_all(workflow_state: :published)

      return head :ok
    end

    render json: { error: e.message }, status: :unprocessable_entity
  end

  # Count of the AI rubric-grading feedback comments awaiting publication in this assessment's submissions -- the
  # written-answer counterpart of #auto_feedback_count, which counts feedback on student code.
  def rubric_feedback_count
    authorize!(:manage, @assessment)

    render json: { count: draft_rubric_feedback_posts(student_course_users).count }, status: :ok
  end

  # Publishes those comments, exactly as finalising a submission does under the publish-on-finalise feedback
  # workflow. Unlike #publish_auto_feedback there is no overall rating to record.
  def publish_rubric_feedback
    authorize!(:manage, @assessment)

    ActiveRecord::Base.transaction do
      Course::Assessment::Answer::AiGeneratedPostService.publish_drafts!(
        draft_rubric_feedback_posts(student_course_users)
      )
    end
    head :ok
  end

  def requirements
    requirements = @assessment.specific_conditions.filter_map do |condition|
      condition.title unless current_course_user.present? && condition.satisfied_by?(current_course_user)
    end

    render json: requirements
  end

  # This endpoint provides the view. The actual data is fetched client-side from the statistics module.
  def statistics
    authorize!(:read_statistics, current_course)
  end

  # This endpoint provides the view. The actual data is fetched client-side from the plagiarism module.
  def plagiarism
    authorize!(:manage_plagiarism, current_course)
  end

  protected

  def load_assessment_options
    return super if skip_tab_filter?

    { through: :tab }
  end

  private

  # Drives the view-only version badge on the container course's assessment index. Every published
  # snapshot keeps its original title and shares one tab, so without it an admin sees an
  # undifferentiated pile of identically-named assessments. Skipped everywhere else.
  #
  # @return [Hash{Integer => Hash}]
  def marketplace_version_labels
    Course::Assessment::Marketplace::ListingVersion.labels_for_assessments(@assessments.pluck(:id))
  end

  # The single-assessment reading of the same labels, for `show`. Nil for a container assessment that
  # is neither a snapshot nor a listing's working copy — one authored in the container directly.
  #
  # A snapshot additionally carries where to edit the content it froze. Merged here rather than in
  # `labels_for_assessments`, which the index shares and has no use for the field.
  #
  # @return [Hash, nil]
  def marketplace_version_label
    label = Course::Assessment::Marketplace::ListingVersion.
            labels_for_assessments([@assessment.id])[@assessment.id]
    return nil if label.nil?
    # Skipped for the working copy: the source assessment is this page.
    return label if label[:published_at].nil?

    label.merge(source_assessment_url: source_assessment_url(label[:listing_id]))
  end

  # Absolute, and carrying the source assessment's own host: a course id only resolves on its
  # instance's host, and a listing's source lives on whichever instance published it. Nil for an
  # orphaned listing, whose source was deleted and whose rebuild has not landed.
  #
  # @param [Integer] listing_id
  # @return [String, nil]
  def source_assessment_url(listing_id)
    ActsAsTenant.without_tenant do
      listing = Course::Assessment::Marketplace::Listing.
                includes(authoring_assessment: { lesson_plan_item: { course: :instance } }).
                find_by(id: listing_id)
      assessment = listing&.authoring_assessment
      next nil if assessment.nil?

      course_assessment_url(assessment.course_id, assessment,
                            **assessment.course.instance.host_options)
    end
  end

  def load_assessment_submission_counts
    @all_students = current_course.course_users.students.without_phantom_users
    @assessment_counts = num_submitted_students_hash
  end

  def question_order_ids
    @question_order_ids ||= begin
      integer_type = ActiveModel::Type::Integer.new
      params.require(:question_order).map { |id| integer_type.cast(id) }
    end
  end

  def assessment_params
    base_params = [:title, :description, :base_exp, :time_bonus_exp, :start_at, :end_at, :tab_id,
                   :bonus_end_at, :published, :autograded, :show_mcq_mrq_solution, :show_private,
                   :show_evaluation, :use_public, :use_private, :use_evaluation, :has_personal_times,
                   :affects_personal_times, :block_student_viewing_after_submitted, :has_todo,
                   :time_limit, :is_koditsu_enabled, :show_rubric_to_students,
                   :is_late_submission_allowed]
    base_params += if autograded?
                     [:skippable, :allow_partial_submission, :show_mcq_answer]
                   else
                     [:view_password, :session_password, :tabbed_view, :delayed_grade_publication]
                   end
    params.require(:assessment).permit(*base_params, folder_params)
  end

  def auto_feedback_count_params
    params.require(:course_users)
  end

  def publish_auto_feedback_params
    params.require(:assessment).permit(:course_users, :rating)
  end

  def autograded_params
    params.require(:assessment).permit(:autograded)
  end

  # Randomized Assessment is temporarily hidden (PR#5406)
  # def randomization_params
  #   params.require(:assessment).permit(:randomization)
  # end

  # Infer the autograded state from @assessment or params.
  def autograded?
    if @assessment&.autograded
      true
    elsif @assessment && @assessment.autograded == false
      false
    else
      params[:assessment] && params[:assessment][:autograded]
    end
  end

  # Merges the parameters for category and tab IDs from either the assessment parameter or the
  # query string.
  def tab_params
    params.permit(:category, :tab, assessment: [:category, :tab]).tap do |tab_params|
      tab_params.merge!(tab_params.delete(:assessment)) if tab_params.key?(:assessment)
    end
  end

  # Checks to see if the assessment resource requires should be filtered by tab and category.
  #
  # Currently only index, new, and create actions require filtering.
  def skip_tab_filter?
    !['index', 'new', 'create'].include?(params[:action])
  end

  def tab
    @tab ||=
      if skip_tab_filter?
        super
      elsif tab_params[:tab]
        category.tabs.find(tab_params[:tab])
      else
        category.tabs.first!
      end
  end

  def category
    @category ||=
      if skip_tab_filter?
        super
      elsif tab_params[:category]
        current_course.assessment_categories.find(tab_params[:category])
      else
        current_course.assessment_categories.first!
      end
  end

  def load_question_duplication_data
    @question_duplication_dropdown_data = ordered_assessments_by_tab
  end

  # Maps question ids to their respective questions
  #
  # @return [Hash{Integer => Course::QuestionAssessment}]
  def question_assessments_hash
    @question_assessments_hash ||= @assessment.question_assessments.to_h do |qa|
      [qa.id, qa]
    end
  end

  # Checks if a proposed question ordering is valid
  #
  # @param [Array<Integer>] proposed_ordering
  # @return [Boolean]
  def valid_ordering?(proposed_ordering)
    question_assessments_hash.keys.sort == proposed_ordering.sort
  end

  # Whether the request switches the assessment's Koditsu mode in a course linked to Koditsu v1, where it is frozen:
  # switching it on would retire a working assessment along with the course's v1 ones, and switching it off would
  # reopen a retired one as a plain Coursemology assessment. A request repeating the current mode is not a switch,
  # and neither is one that leaves the field out; an explicit null counts as off, which is how it would be saved.
  def koditsu_v1_mode_change?
    return false unless current_course.koditsu_v1_linked?

    assessment_fields = params[:assessment]
    return false unless assessment_fields.respond_to?(:key?) && assessment_fields.key?(:is_koditsu_enabled)

    ActiveModel::Type::Boolean.new.cast(assessment_fields[:is_koditsu_enabled]).present? !=
      @assessment.attribute_in_database(:is_koditsu_enabled).present?
  end

  def koditsu_invitable?
    is_course_koditsu_enabled = current_course.component_enabled?(Course::KoditsuPlatformComponent)
    is_assessment_koditsu_enabled = @assessment.koditsu_assessment_id && @assessment.is_koditsu_enabled

    is_course_koditsu_enabled && is_assessment_koditsu_enabled
  end

  # Staff are always invited, so that they keep their access to the assessment on Koditsu. Students are invited only
  # when selected.
  def selected_koditsu_invitees
    course_users = current_course.course_users
    selected_students = course_users.students.where(id: params.require(:course_user_ids))

    course_users.where.not(role: :student).or(selected_students)
  end

  def create_koditsu_invitation_job
    is_course_koditsu_enabled = current_course.component_enabled?(Course::KoditsuPlatformComponent)
    is_assessment_koditsu_enabled = @assessment.koditsu_assessment_id && @assessment.is_koditsu_enabled

    return unless is_course_koditsu_enabled && is_assessment_koditsu_enabled

    return if Time.zone.now > @assessment.end_at

    if Time.zone.now > @assessment.start_at - 12.hours
      Course::Assessment::InviteToKoditsuJob.perform_later(@assessment.id, @assessment.updated_at)
    else
      execute_koditsu_invitation_job_later
    end
  end

  def execute_koditsu_invitation_job_later
    Course::Assessment::InviteToKoditsuJob.
      set(wait_until: @assessment.start_at - 12.hours).
      perform_later(@assessment.id, @assessment.updated_at)
  end

  def create_fetch_koditsu_submissions_job
    is_course_koditsu_enabled = current_course.component_enabled?(Course::KoditsuPlatformComponent)
    is_assessment_koditsu_enabled = @assessment.koditsu_assessment_id && @assessment.is_koditsu_enabled

    return unless is_course_koditsu_enabled && is_assessment_koditsu_enabled

    return if Time.zone.now > @assessment.end_at

    Course::Assessment::Submission::FetchSubmissionsFromKoditsuJob.
      set(wait_until: @assessment.end_at).
      perform_later(@assessment.id, @assessment.updated_at, current_user)
  end

  # Mapping of `tab_id`s to their compound titles. If the tab is the only one in its category,
  # the category title is used. Otherwise, the category is prepended to the tab title.
  #
  # @return [Hash{Integer => String}]
  def compound_tab_titles
    @compound_tab_titles ||= begin
      category_titles = current_course.assessment_categories.pluck(:id, :title).to_h
      current_course.assessment_tabs.pluck(:id, :category_id, :title).
        group_by { |_, category_id, _| category_id }.
        flat_map do |category_id, tabs|
          category_title = category_titles[category_id]
          tabs.map do |id, _, title|
            [id, (tabs.length > 1) ? "#{category_title} - #{title}" : category_title]
          end
        end.to_h
    end
  end

  # Data used to populate the 'duplicate question' downdown.
  # The assessments are sectioned by tabs and ordered by date and time.
  #
  # @return [Array<Hash{title: String, assessments: Array}>] Array containing one hash per tab.
  def ordered_assessments_by_tab
    tabs = current_course.assessments.ordered_by_date_and_title.
           pluck(:id, :tab_id, 'course_lesson_plan_items.title', :is_koditsu_enabled).
           group_by { |_, tab_id, _, _| tab_id }.
           map do |tab_id, assessments|
             {
               title: compound_tab_titles[tab_id],
               assessments: assessments.map do |id, _, title, is_koditsu|
                 { id: id, title: title, is_koditsu: is_koditsu }
               end
             }
           end
    tabs.sort_by { |tab_hash| tab_hash[:title] }
  end

  def student_course_users
    current_course.course_users_by_type(params[:course_users], current_course_user)
  end

  def can_access_assessment?
    return true unless @assessment.view_password_protected?

    can?(:access, @assessment) || can?(:manage, @assessment)
  end

  def authentication_service
    @authentication_service ||= Course::Assessment::AuthenticationService.new(@assessment, current_session_id)
  end

  def submissions
    @submissions ||=
      if @assessment.submissions.loaded?
        @assessment.submissions.select { |s| s.creator_id == current_user.id }
      else
        @assessment.submissions.where(creator_id: current_user.id)
      end
  end

  # Fetch all draft file annotation posts (generated by Codaveri)
  def draft_file_annotation_posts(course_users)
    programming_answer_ids =
      Course::Assessment::Answer.
      includes(:submission).
      where({ submission: { assessment_id: @assessment.id, creator_id: course_users.pluck(:user_id) } }).
      where(actable_type: Course::Assessment::Answer::Programming.name).
      pluck(:actable_id)

    file_annotation_ids =
      Course::Assessment::Answer::ProgrammingFileAnnotation.
      includes(file: :answer).
      where({ file: { answer: programming_answer_ids } }).
      pluck(:id)

    # Topics are polymorphic, so the actable type has to be pinned: otherwise any topic whose actable id matches an
    # annotation id -- say a question's comment thread, in any course -- would be counted and published here too.
    Course::Discussion::Post.unscoped.
      only_draft_posts.
      includes(:topic).
      where(topic: { actable_type: Course::Assessment::Answer::ProgrammingFileAnnotation.name,
                     actable_id: file_annotation_ids })
  end

  # The AI rubric-grading feedback drafts on the question comment threads of the given users' submissions to this
  # assessment. AiGeneratedPostService.publish_drafts! narrows to AI drafts again, so this is only the scope.
  def draft_rubric_feedback_posts(course_users)
    submission_question_ids =
      Course::Assessment::SubmissionQuestion.
      joins(:submission).
      where(submission: { assessment_id: @assessment.id, creator_id: course_users.pluck(:user_id) }).
      select(:id)

    Course::Discussion::Post.
      only_draft_posts.
      where(is_ai_generated: true).
      joins(:topic).
      where(topic: { actable_type: Course::Assessment::SubmissionQuestion.name,
                     actable_id: submission_question_ids })
  end

  alias_method :load_submissions, :submissions
  alias_method :sync_assessment_and_question_in_koditsu, :sync_with_koditsu
end
