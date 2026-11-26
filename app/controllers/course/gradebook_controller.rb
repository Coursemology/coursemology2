# frozen_string_literal: true
class Course::GradebookController < Course::ComponentController
  include Course::Gradebook::WeightParsingConcern

  before_action :authorize_read_gradebook!
  before_action :preload_levels, only: [:index, :update_weights]

  def index
    respond_to do |format|
      format.json { load_gradebook }
    end
  end

  # Internal-assessment grades for the requested users. index leaves them out because they cost
  # students x answers to compute. A POST, so the ids travel in the body: a whole class's ids
  # outgrow the URL limits in front of Rails. Any course user's grades can be requested, staff
  # included, though the tables show only students. Ids that aren't users of this course are
  # ignored; intersecting with the course's users keeps the query bounded by course size.
  def grades
    @submissions = Course::Assessment::Submission.grade_summary(
      student_ids: current_course.course_users.pluck(:user_id) & grades_params_student_ids,
      assessment_ids: fetch_published_assessments.pluck(:id)
    )
  end

  # Responds with the index payload, so the client takes the saved weights and each student's
  # level contribution from the server instead of re-deriving them.
  def update_weights
    authorize! :manage_gradebook_weights, current_course
    updates = (update_weights_params[:weights] || []).map { |entry| parse_weight_entry(entry) }
    persist_weight_updates(updates)
    load_gradebook
    render 'index'
  rescue ActiveRecord::RecordInvalid, ActiveRecord::RecordNotFound, ArgumentError => e
    render json: { errors: { base: e.message } }, status: :unprocessable_entity
  end

  private

  def load_gradebook
    @weighted_view_enabled = @settings.weighted_view_enabled
    @published_assessments = fetch_published_assessments
    @categories, @tabs = fetch_categories_and_tabs
    @students = fetch_students
    @course_max_level = [current_course.levels.count - 1, 0].max
    assessment_ids = @published_assessments.pluck(:id)
    load_weighted_view(assessment_ids) if @weighted_view_enabled
    @assessment_max_grades = Course::Assessment.max_grades(assessment_ids)
    @student_level_contributions = compute_student_level_contributions
    load_externals
    load_tab_weights if @weighted_view_enabled
  end

  # Each tab's weight, keyed by tab id (an external assessment's synthetic id for its tab), in the
  # order index renders the tabs. While no tab has a weight, every tab gets an equal share of 100,
  # so the weighted view is usable before anyone configures it. These defaults aren't saved.
  def load_tab_weights
    saved = @tabs.to_h { |tab| [tab.id, @tab_contributions[tab.id]&.weight || 0] }.
            merge(@external_assessments.to_h do |external|
              [external.synthetic_tab_id, @external_contributions[external.id]&.weight || 0]
            end)
    @using_default_weights = saved.present? && saved.values.all?(&:zero?)
    @tab_weights = @using_default_weights ? saved.keys.zip(Course::Gradebook.equal_weights(saved.size)).to_h : saved
  end

  # Persists tab weights, external-assessment weights (negative tab ids), and the optional
  # level contribution atomically, so a mixed save from the single weights request can't desync.
  def persist_weight_updates(updates)
    external_updates, tab_updates = updates.partition { |entry| entry[:tab_id] < 0 }
    ActiveRecord::Base.transaction do
      Course::Gradebook::TabContribution.bulk_update(course: current_course, updates: tab_updates)
      Course::Gradebook::ExternalContribution.bulk_update(course: current_course, updates: external_updates)
      persist_level_contribution
      persist_cap_total
    end
  end

  # Persists the gradebook-wide cap-at-100 policy flag. Skipped when the client
  # didn't send it, so unrelated weight saves leave the setting untouched.
  def persist_cap_total
    return unless params.key?(:capTotal)

    # cast(nil) is nil, which would defeat the boolean == comparison below (false != nil)
    # and persist a non-boolean; coerce to a strict boolean so an omitted-but-present
    # value settles to false instead of forcing a needless write on every request.
    new_value = ActiveRecord::Type::Boolean.new.cast(params[:capTotal]) || false
    return if @settings.cap_weighted_total == new_value

    @settings.cap_weighted_total = new_value
    current_course.save!
  end

  def authorize_read_gradebook!
    authorize! :read_gradebook, current_course
  end

  def load_weighted_view(assessment_ids)
    @level_config = current_course.gradebook_level_config
    load_weighted_view_contributions(assessment_ids)
  end

  def load_weighted_view_contributions(assessment_ids)
    @tab_contributions = Course::Gradebook::TabContribution.
                         where(tab_id: @tabs.map(&:id)).index_by(&:tab_id)
    @assessment_contributions = Course::Gradebook::AssessmentContribution.
                                where(assessment_id: assessment_ids).index_by(&:assessment_id)
  end

  # Weights are stored as DECIMAL(5,2); round at the boundary so the echoed response
  # matches the persisted value and the custom-weight sum check stays exact at 2dp.
  def parse_weight_entry(entry)
    {
      tab_id: entry[:tabId].to_i,
      weight: parse_weight(entry[:weight]).round(2),
      weight_mode: entry[:weightMode] || 'equal',
      excluded_assessment_ids: (entry[:excludedAssessmentIds] || []).map(&:to_i),
      assessment_weights: (entry[:assessmentWeights] || []).map do |aw|
        { assessment_id: aw[:assessmentId].to_i, weight: parse_weight(aw[:weight]).round(2) }
      end
    }.merge(parse_keep_highest(entry))
  end

  # Only forward keepHighest when the client actually sent it, so an omitted field
  # retains the previously persisted value rather than resetting to 0 downstream.
  def parse_keep_highest(entry)
    return {} unless entry.key?(:keepHighest)

    { keep_highest: entry[:keepHighest].to_i }
  end

  def update_weights_params
    params.permit(
      weights: [:tabId, :weight, :weightMode, :keepHighest,
                excludedAssessmentIds: [], assessmentWeights: [:assessmentId, :weight]]
    )
  end

  def grades_params_student_ids
    Array(params.permit(studentIds: [])[:studentIds]).map(&:to_i)
  end

  def persist_level_contribution
    attrs = level_contribution_attrs
    return nil if attrs.nil?

    Course::Gradebook::LevelConfig.upsert_for(course: current_course, attrs: attrs)
  end

  def level_contribution_attrs
    lc = params[:levelContribution]
    return nil if lc.blank?

    permitted = lc.permit(:enabled, :formula, :weight, :show, :clamp, formulaAst: {})
    formula_ast = permitted[:formulaAst]
    attrs = {
      enabled: permitted[:enabled],
      formula: permitted[:formula],
      formula_ast: formula_ast.present? ? formula_ast.to_h : nil,
      weight: permitted[:weight],
      show: permitted[:show]
    }
    # Only forward :clamp when the client actually sent it, so LevelConfig.upsert_for's
    # default-true fallback applies on omission rather than persisting NULL.
    attrs[:clamp] = permitted[:clamp] if permitted.key?(:clamp)
    attrs
  end

  def component
    current_component_host[:course_gradebook_component]
  end

  def fetch_categories_and_tabs
    tabs = @published_assessments.map(&:tab).uniq(&:id)
    [tabs.map(&:category).uniq(&:id), tabs]
  end

  def load_externals
    # Tie-break by id: positions are not unique (no unique index; concurrent
    # creates can collide on MAX+1), so order(:position) alone is nondeterministic.
    @external_assessments = Course::ExternalAssessment.for_course(current_course).order(:position, :id).
                            includes(:gradebook_contribution, external_assessment_grades: :course_user).to_a
    @external_grades = @external_assessments.flat_map(&:external_assessment_grades)
    @external_contributions = @external_assessments.
                              index_by(&:id).
                              transform_values(&:gradebook_contribution)
  end

  def fetch_students
    current_course.course_users.students.without_phantom_users.
      calculated(:experience_points).includes(user: :emails).to_a.
      sort_by { |cu| cu.user.name }
  end

  def fetch_published_assessments
    current_course.assessments.
      published.
      includes(tab: :category).
      joins(tab: :category).
      reorder('course_assessment_categories.weight, course_assessment_tabs.weight, course_assessments.id')
  end

  # Pre-loads course levels to avoid N+1 queries when each course_user.level_number is rendered.
  # level_number is derived, not an association (it buckets EXP against course.levels), so it
  # can't be added to fetch_students' includes. See Course::LevelsConcern#level_for.
  def preload_levels
    current_course.levels.to_a
  end

  def compute_student_level_contributions
    return {} unless @level_config&.enabled

    @students.to_h do |cu|
      [cu.user_id, @level_config.evaluate_for(level: cu.level_number)]
    end
  end
end
