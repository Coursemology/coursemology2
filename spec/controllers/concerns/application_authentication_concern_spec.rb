# frozen_string_literal: true
require 'rails_helper'

RSpec.describe ApplicationAuthenticationConcern do
  # A token as Authentication::JwtVerificationService returns it: claims with symbolized keys.
  def host_with_claims(claims)
    Object.new.extend(ApplicationAuthenticationConcern).tap do |host|
      host.instance_variable_set(:@decoded_token, Authentication::VerificationService::Response.new(claims, nil))
    end
  end

  describe '#current_session_id' do
    # Keycloak 26 no longer sends session_state. A nil session ID would let
    # Course::Assessment::AuthenticationService skip assessment view passwords.
    it 'reads the sid claim' do
      host = host_with_claims({ email: 'user@example.org', sid: 'a-session' })

      expect(host.current_session_id).to eq('a-session')
    end

    # Keycloak 24 sends both claims, with the same value.
    it 'falls back to the session_state claim' do
      host = host_with_claims({ email: 'user@example.org', session_state: 'a-session' })

      expect(host.current_session_id).to eq('a-session')
    end
  end
end
