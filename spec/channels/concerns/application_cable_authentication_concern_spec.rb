# frozen_string_literal: true
require 'rails_helper'

RSpec.describe ApplicationCableAuthenticationConcern do
  # A token as Authentication::JwtVerificationService returns it: claims with symbolized keys.
  def host_with_claims(claims)
    Object.new.extend(ApplicationCableAuthenticationConcern).tap do |host|
      host.instance_variable_set(:@decoded_token, Authentication::VerificationService::Response.new(claims, nil))
    end
  end

  describe '#retrieve_current_session_id' do
    # Keycloak 26 no longer sends session_state.
    it 'reads the sid claim' do
      host = host_with_claims({ email: 'user@example.org', sid: 'a-session' })

      expect(host.retrieve_current_session_id).to eq('a-session')
    end

    # Keycloak 24 sends both claims, with the same value.
    it 'falls back to the session_state claim' do
      host = host_with_claims({ email: 'user@example.org', session_state: 'a-session' })

      expect(host.retrieve_current_session_id).to eq('a-session')
    end
  end
end
