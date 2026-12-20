# frozen_string_literal: true

# Set proxy to connect in keycloak server
Keycloak.proxy = ''
# If true, then all request exception will explode in application (this is the default value)
Keycloak.generate_request_exception = true
# controller that manage the user session
Keycloak.keycloak_controller = 'session'
# realm name (only if the installation file is not present)
Keycloak.realm = Rails.application.credentials.dig(:keycloak, :realm) || 'coursemology'
# realm url (only if the installation file is not present). Without a trailing slash: the gem appends
# "/realms/...", and Keycloak 26 refuses paths containing "//" ("Request path not normalized").
Keycloak.auth_server_url =
  (Rails.application.credentials.dig(:keycloak, :auth_server_url) || 'http://localhost:8443').chomp('/')
# The introspect of the token will be executed every time the Keycloak::Client.has_role? method is invoked,
# if this setting is set to true.
Keycloak.validate_token_when_call_has_role = false
