# frozen_string_literal: true
json.submissions @submissions do |sub|
  json.submissionId sub.submission_id
  json.studentId sub.student_id
  json.assessmentId sub.assessment_id
  json.grade sub.grade&.to_f
end
