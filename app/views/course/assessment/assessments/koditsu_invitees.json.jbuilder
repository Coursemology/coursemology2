# frozen_string_literal: true
json.invitees @students do |course_user|
  json.id course_user.id
  json.name course_user.name.strip
  json.email course_user.user.email
  json.groups course_user.groups.map(&:name)
end
