# frozen_string_literal: true
require 'rails_helper'

# Runs against the live Keycloak (coursemology_test realm), like keycloak_backend_client_privileges_spec.rb.
# Keycloak sends no email: its own email verification is off. Instead, the realm's browser flow
# ("browser with email check") refuses a user whose email Coursemology hasn't confirmed, using the
# EMAIL_VERIFIED attribute from the federation provider's queries.
RSpec.feature 'Keycloak email confirmation', :keycloak_integration, js: true do
  let(:instance) { Instance.default }

  with_tenant(:instance) do
    let(:user_email) { create(:user_email, :unconfirmed) }
    let(:user) { user_email.user }

    def sign_in_through_keycloak(user)
      visit new_user_session_path
      fill_in 'Email', with: user.email
      fill_in 'Password', with: password_for(user)
      click_button 'Sign In'
    end

    scenario 'A user whose email is unconfirmed is refused, with a link to resend the confirmation' do
      sign_in_through_keycloak(user)

      expect(page).to have_text('Your email account has not been verified. Please verify your email before proceeding.')
      expect(page).to have_link('Resend confirmation email', href: /confirmation\/new\z/)
      expect(page).not_to have_css('div[data-testid="user-menu-button"]')
    end

    # Keycloak caches the federation provider's users, with EMAIL_VERIFIED as it was when the user was
    # looked up. The cache expires a minute after that, or a second in this realm.
    scenario 'The user signs in once the email is confirmed and the cached user has expired' do
      sign_in_through_keycloak(user)
      expect(page).to have_text('Your email account has not been verified.')

      user_email.update!(confirmed_at: Time.zone.now)
      sleep 1
      login_as(user)
    end

    # Password grants go through the direct-grant flow, which has no email check, so no client in the
    # realm accepts them. By default admin-cli would.
    scenario 'An unconfirmed user cannot get a token with a password grant' do
      response = Net::HTTP.post_form(
        URI("#{Keycloak.auth_server_url}/realms/#{Keycloak.realm}/protocol/openid-connect/token"),
        grant_type: 'password', client_id: 'admin-cli', username: user.email, password: password_for(user)
      )

      expect(response.code).to eq('400')
      expect(JSON.parse(response.body)['error']).to eq('unauthorized_client')
    end
  end
end
