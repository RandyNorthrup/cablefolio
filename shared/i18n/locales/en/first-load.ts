// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

// The English messages of the first script a browser loads: the sign-in pages
// and the frame around every page. The rest of the catalog (app.ts) comes with
// the signed-in app, so that opening the sign-in page does not carry it.

export const FIRST_LOAD_EN = {
  'activity_bar.working': 'Working',
  'app_routes.loading': 'Loading…',
  'app.status_region': 'App status',
  'auth_brand.this_link_is_missing_its':
    'This link is missing its token. Open the link from the email again.',
  'checklist_steps.cancel': 'Cancel',
  'docs_frame.about_this_app': 'About this app',
  'error_boundary.go_home': 'Go home',
  'error_boundary.reload': 'Reload',
  'error_boundary.something_went_wrong': 'Something went wrong',
  'fields.loading_the_camera': 'Loading the camera…',
  'forgot_page.back_to_sign_in': 'Back to sign in',
  'forgot_page.email_or_username': 'Email or username',
  'forgot_page.enter_your_email_address_or':
    'Enter your email address or username. The email address on the account gets a link to choose a new password.',
  'forgot_page.if_that_account_has_an':
    'If that account has an email address, a link is on its way. It works for',
  'forgot_page.minutes': 'minutes.',
  'import_review_page.or': 'or',
  'invite_page.accept_the_invitation': 'Accept the invitation',
  'invite_page.already_has_an_account': 'already has an account.',
  'invite_page.as': 'as',
  'invite_page.ask_whoever_invited_you_to': '. Ask whoever invited you to send it again.',
  'invite_page.choose_a_password': 'Choose a password',
  'invite_page.invited': 'invited',
  'invite_page.join': 'Join',
  'invite_page.reading_the_invitation': 'Reading the invitation…',
  'invite_page.sign_in_as': 'Sign in as',
  'invite_page.to_accept': 'to accept',
  'invite_page.your_name': 'Your name',
  'login_page.create_an_account': 'Create an account',
  'login_page.forgot_your_password': 'Forgot your password?',
  'login_page.private_app_sign_in_with': 'Private app · sign in with your account.',
  'login_page.sign_in_to_your_client': 'Sign in to your client map.',
  'login_page.start_over': 'Start over',
  'login_page.xxxx_xxxx': 'xxxx-xxxx',
  'login_page.your_session_ended_sign_in': 'Your session ended. Sign in again.',
  'migration_import_page.continue_with': 'Continue with',
  'offline_banner.conflict': 'conflict',
  'offline_banner.you_re_offline_changes_are':
    'You’re offline. Changes are saved here and sent when you’re back.',
  'password_change_gate.set_password': 'Set password',
  'password_form.a_generated_one_stays_visible':
    'A generated one stays visible so you can pass it on.',
  'password_form.confirm_new_password': 'Confirm new password',
  'password_form.current_password': 'Current password',
  'password_form.generate_a_password': 'Generate a password',
  'password_form.new_password': 'New password',
  'provider_buttons.other_ways_to_sign_in': 'Other ways to sign in',
  'reset_page.choose_a_new_password': 'Choose a new password.',
  'reset_page.this_link_is_missing_its':
    'This link is missing its token. Open the link from the email again, or ask for a new one.',
  'reset_page.your_password_is_set_sign': 'Your password is set. Sign in with it.',
  'session_gate.checking_your_session': 'Checking your session…',
  'session_gate.could_not_reach_the_server':
    'Could not reach the server to check your session. Reload to try again.',
  'signup_page.accounts_here_are_made_by':
    'Accounts here are made by invitation. Ask your organization’s owner or an admin to invite you.',
  'signup_page.and': 'and',
  'signup_page.check_your_inbox_a_link': 'Check your inbox: a link to',
  'signup_page.confirms_the_address_and_creates':
    'confirms the address and creates your account. It works for',
  'signup_page.explains_what_you_enter': 'explains how we use what you enter here.',
  'signup_page.organisation_name': 'Organization name',
  'signup_page.start_on': 'Start on',
  'signup_page.start_your_organisation': 'Start your organization.',
  'signup_page.stop_the': '. The',
  'signup_page.you_will_be_asked_to_agree':
    'Before your organization opens you will be asked to agree to the',
  'status_message.checking_your_account': 'Checking your account…',
  'terms.data_processing_agreement': 'Data processing agreement',
  'terms.privacy_policy': 'Privacy policy',
  'terms.terms_of_service': 'Terms of service',
  'user_form.email': 'Email',
  'vault.password': 'Password',
  'verify_page.confirm_that_this_address_is': 'Confirm that this address is yours.',
} as const;
