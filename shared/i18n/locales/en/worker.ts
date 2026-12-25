// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

// English Worker message catalog. Holds SQLite trigger/constraint messages, API
// error messages, entity names for not-found errors, and server-rendered
// share/gallery/one-time/OIDC page copy. Imported only by worker/ so it never
// enters the SPA bundle.

export const WORKER_EN = {
  'billing.checkout_consent':
    'I agree to the [Terms of service]({termsUrl}) and the [Data processing agreement]({dpaUrl}). The plan renews automatically every {interval} at the price shown here until it is canceled, which can be done at any time in the app, in Settings, Billing.',
  'entity.a_location_for_this_property': 'A location for this property',
  'entity.a_placed_property': 'A placed property',
  'entity.access_codes': 'Access codes',
  'entity.account': 'Account',
  'entity.article': 'Article',
  'entity.backup_destination': 'Backup destination',
  'entity.cable_drop': 'Cable run',
  'entity.change': 'Change',
  'entity.checklist': 'Checklist',
  'entity.checklist_step': 'Checklist step',
  'entity.checklist_template': 'Checklist template',
  'entity.circuit': 'Circuit',
  'entity.client': 'Client',
  'entity.connection': 'Connection',
  'entity.contact': 'Contact',
  'entity.credential_request': 'Credential request',
  'entity.credentials': 'Credentials',
  'entity.custom_asset_type': 'Custom asset type',
  'entity.device': 'Device',
  'entity.file': 'File',
  'entity.floor': 'Floor',
  'entity.import': 'Import',
  'entity.invitation': 'Invitation',
  'entity.item': 'Device',
  'entity.linked_sign_in': 'Linked sign-in',
  'entity.note': 'Note',
  'entity.one_time_link': 'One-time link',
  'entity.organisation': 'Organization',
  'entity.organization': 'Organization',
  'entity.pathway': 'Pathway',
  'entity.photo': 'Photo',
  'entity.photos_or_files_under_this_property': 'Photos or files under this property',
  'entity.port_group': 'Port group',
  'entity.power_feed': 'Power feed',
  'entity.preset': 'Preset',
  'entity.property': 'Property',
  'entity.property_template': 'Property template',
  'entity.provider': 'Provider',
  'entity.rack': 'Rack',
  'entity.reading': 'Reading',
  'entity.record': 'Record',
  'entity.recycle_bin_entry': 'Recycle bin entry',
  'entity.related_record': 'Related record',
  'entity.relationship': 'Relationship',
  'entity.reservation': 'Reservation',
  'entity.responsible_person': 'Responsible person',
  'entity.room': 'Room',
  'entity.room_on_this_property': 'Room on this property',
  'entity.run_in_this_pathway': 'Run in this pathway',
  'entity.sample_client': 'Sample client',
  'entity.scheduled_deletion': 'Scheduled deletion',
  'entity.second_factor': 'Second factor',
  'entity.service_entry': 'Service entry',
  'entity.service_notice': 'Service notice',
  'entity.service_request': 'Service request',
  'entity.session': 'Session',
  'entity.share_link': 'Share link',
  'entity.sign_off': 'Sign-off',
  'entity.signature': 'Signature',
  'entity.stack': 'Stack',
  'entity.stock_place': 'Stock place',
  'entity.support_grant': 'Support grant',
  'entity.tag': 'Tag',
  'entity.that_resource_type': 'That resource type',
  'entity.the_checklist_step': 'The checklist step',
  'entity.the_client': 'The client',
  'entity.the_linked_node': 'The linked record',
  'entity.the_logo': 'The logo',
  'entity.the_node': 'The record',
  'entity.the_picture': 'The picture',
  'entity.the_pin': 'The pin',
  'entity.the_shape': 'The shape',
  'entity.token': 'Token',
  'entity.user': 'User',
  'entity.vault_entry': 'Vault entry',
  'entity.view': 'View',
  'entity.vlan': 'VLAN',
  'entity.webhook': 'Webhook',
  'entity.wlan': 'WLAN',
  'entity.work_order': 'Work order',
  'entity.work_order_line': 'Work order task',
  'entity.work_order_template': 'Work-order template',
  'err.a_client_account_must_be_limited': 'A client account must be limited to a client',
  'err.a_client_account_raises_a_request':
    'A client account raises a request; the team answers and closes it',
  'err.a_custom_asset_type_already_has': 'A custom asset type already has that name',
  'err.a_device_cannot_hang_off_its': 'A device cannot hang off its own port',
  'err.a_floor_links_only_to_nodes': 'A floor links only to places and devices in its own property',
  'err.a_length_from_the_plan_must': 'A length from the plan must say what the length is',
  'err.a_manifest_needs_since_the_time': 'A manifest needs `since`, the time of the last one',
  'err.a_port_number_needs_the_device': 'A port number needs the device it is on',
  'err.a_preset_face_belongs_in_layout': 'A preset face belongs in layout, not in device details',
  'err.a_punch_pin_names_a_step':
    'A punch pin names a step of one of its own property’s checklists',
  'err.a_rack_only_device_is_not': 'A rack-only device is not placed on the floor plan',
  'err.a_record_cannot_relate_to_itself': 'A record cannot relate to itself',
  'err.a_request_is_answered_from_the':
    "A request is answered from the client''s own portal account; add the login to the vault directly",
  'err.a_reservation_starts_at_or_below': 'A reservation starts at or below the unit it ends on',
  'err.a_revision_of_a_plan_is': 'A revision of a plan is a plan',
  'err.a_room_is_not_one_of': 'A room is not one of this client’s',
  'err.a_room_sits_on_a_floor': 'A room sits on a floor of its own property',
  'err.a_run_can_only_join_a': 'A run can only join a pathway in its own property',
  'err.a_run_cannot_go_from_a': 'A run cannot go from a device back to the same device',
  'err.a_shape_names_a_node_with':
    'A shape names a record with both a type and an id, or with neither',
  'err.a_step_takes_a_photo_filed': 'A step takes a photo filed on its own property',
  'err.a_stock_place_already_has_that': 'A stock place already has that name',
  'err.a_stored_secret_does_not_open': 'A stored secret does not open with the configured key',
  'err.a_typed_signature_carries_no_image': 'A typed signature carries no image',
  'err.a_typed_signature_must_not_include_an': 'A typed signature must not include an image file',
  'err.add_an_email_address_to_your':
    'Add an email address to your profile first: the digest goes there',
  'err.add_an_email_address_to_your_2': 'Add an email address to your profile first',
  'err.add_and_confirm_your_email_address':
    'Add and confirm your email address on Profile first: the test goes there',
  'err.address_lookup_is_not_configured': 'Address lookup is not configured',
  'err.an_archived_plan_cannot_take_a': 'An archived plan cannot take a revision; restore it first',
  'err.an_item_cannot_hold_itself': 'A device cannot hold itself',
  'err.an_offset_is_a_whole_number': 'An offset is a whole number from 0',
  'err.archive_the_file_first_only_an':
    'Archive the file first; only an archived file can be deleted for good',
  'err.archive_the_photo_first_only_an':
    'Archive the photo first; only an archived photo can be deleted for good',
  'err.billing_is_not_set_up_on_this': 'Billing is not set up on this server',
  'err.choose_a_file_to_upload': 'Choose a file to upload.',
  'err.choose_a_jpeg_png_or_webp_photo': 'Choose a JPEG, PNG, or WebP photo to upload.',
  'err.choose_a_location_that_belongs_to_this': 'Choose a location that belongs to this property.',
  'err.choose_a_password_for_your_new': 'Choose a password for your new account',
  'err.choose_a_room_belonging_to_this_property': 'Choose a room belonging to this property.',
  'err.choose_a_test_result_floor_plan_or':
    'Choose a test result, floor plan, or other document kind.',
  'err.custom_asset_type_must_be_an': 'Custom asset type must be an identifier',
  'err.custom_values_must_be_bounded_text':
    'Custom values must be bounded text, finite numbers, or booleans',
  'err.deletion_is_already_scheduled_for_this':
    'Deletion is already scheduled for this organization',
  'err.disposable_email_addresses_cannot_be_used':
    'Disposable email addresses cannot be used to sign up; use a work or personal mailbox',
  'err.draw_the_signature_before_signing_off': 'Draw the signature before signing off',
  'err.draw_the_signature_first': 'Draw the signature first',
  'err.enter_a_run_label': 'Enter a run label.',
  'err.enter_your_current_password_to_change_your':
    'Enter your current password to change your email address',
  'err.existing_field_contracts_must_be_preserved':
    'Existing field contracts must be preserved. Add optional fields, rename labels, or add choices; use a new layout for incompatible fields.',
  'err.field_seats_are_not_sold_here':
    'Field seats are not sold here at the interval this subscription is paid at; ask the operator to set the field seat’s Price',
  'err.incorrect_email_username_or_password': 'Incorrect email, username, or password',
  'err.invitations_are_sent_by_email_which':
    'Invitations are sent by email, which is not set up here; add the account on this page instead',
  'err.it_has_been_moved_to_another_client': 'It has been moved to another client since',
  'err.items_can_only_move_within_the': 'Devices can only move within the same property',
  'err.mail_is_not_set_up_on':
    'Mail is not set up on this deployment, so the digest cannot be sent',
  'err.maps_are_not_configured_set_mapbox':
    'Maps are not configured: set MAPBOX_TOKEN on the Worker',
  'err.name_the_rows_to_decide_or': 'Name the rows to decide, or decide every pending row',
  'err.no_audit_of_this_property_is': 'No audit of this property is under way',
  'err.no_other_organization_has_an_owner':
    'No other organization has an owner or admin with a confirmed email address, so there is nobody to send this to',
  'err.not_found': '{what} not found',
  'err.notices_are_sent_by_email_which': 'Notices are sent by email, which is not set up here',
  'err.nothing_can_be_changed_until_terms':
    'Nothing can be changed here until an owner or admin agrees to the terms of service for this organization. Everything can still be read.',
  'err.only_a_camera_marker_carries_a_field': 'Only a camera marker carries a field of view',
  'err.only_a_manager_can_reveal_a': 'Only a manager can reveal a vault entry',
  'err.only_a_manager_can_reveal_access': 'Only a manager can reveal access codes',
  'err.only_a_manager_can_reveal_device': 'Only a manager can reveal device credentials',
  'err.only_a_marker_creates_a_device': 'Only a marker creates a device',
  'err.only_a_marker_draws_a_marker': 'Only a marker draws a marker kind',
  'err.only_a_patch_panel_or_switch': 'Only a patch panel or switch has ports for a run to land on',
  'err.only_a_plan_takes_a_revision': 'Only a plan takes a revision; anything else is a new file',
  'err.only_a_plan_that_is_an': 'Only a plan that is an image can be a floor underlay',
  'err.only_a_plan_that_is_an_2': 'Only a plan that is an image can carry pins',
  'err.only_a_punch_pin_stands_for': 'Only a punch pin stands for a checklist step',
  'err.only_a_request_nobody_has_answered': 'Only a request nobody has answered can be canceled',
  'err.only_an_account_that_could_delete': 'Only an account that could delete this can restore it',
  'err.only_an_admin_can_manage_custom':
    'Only the owner, or an admin not limited to one client, manages custom asset types',
  'err.only_an_admin_can_rotate_the': 'Only an admin can rotate the credential key',
  'err.only_an_admin_or_owner_can': 'Only an admin or owner can purge the recycle bin',
  'err.only_an_admin_or_the_owner': 'Only an admin or the owner manages tokens of other accounts',
  'err.only_an_admin_or_the_owner_10':
    'Only an admin or the owner reads the credential exposure report',
  'err.only_an_admin_or_the_owner_11': 'Only an admin or the owner invites people',
  'err.only_an_admin_or_the_owner_12': 'Only an admin or the owner changes how people sign in',
  'err.only_an_admin_or_the_owner_13':
    'Only an admin or the owner changes organization language and currency',
  'err.only_an_admin_or_the_owner_14': 'Only an admin or the owner views encryption key status',
  'err.only_an_admin_or_the_owner_15':
    'Only an admin or the owner can rotate the organization’s encryption key',
  'err.only_an_admin_or_the_owner_16': 'Only an admin or the owner views deletion status',
  'err.only_an_admin_or_the_owner_17': 'Only an admin or the owner views support grants',
  'err.only_an_admin_or_the_owner_18': 'Only an admin or the owner can grant support access',
  'err.only_an_admin_or_the_owner_19': 'Only an admin or the owner can revoke a support grant',
  'err.only_an_admin_or_the_owner_2':
    'Only an admin or the owner can archive or unarchive a client or property',
  'err.only_an_admin_or_the_owner_20': 'Only an admin or the owner can delete a photo for good',
  'err.only_an_admin_or_the_owner_21': 'Only an admin or the owner can delete a property',
  'err.only_an_admin_or_the_owner_22': 'Only an admin or the owner can re-open a signed record',
  'err.only_an_admin_or_the_owner_23':
    'Only an admin or the owner with every client adds or removes the sample client',
  'err.only_an_admin_or_the_owner_24': 'Only an admin or the owner can change the stock places',
  'err.only_an_admin_or_the_owner_25': 'Only an admin or the owner manages accounts',
  'err.only_an_admin_or_the_owner_26': 'Only an admin or the owner manages webhooks',
  'err.only_an_admin_or_the_owner_3': 'Only an admin or the owner can delete a file for good',
  'err.only_an_admin_or_the_owner_4': 'Only an admin or the owner reads the audit log',
  'err.only_an_admin_or_the_owner_5':
    'Only an admin or the owner with every client manages backups',
  'err.only_an_admin_or_the_owner_6':
    'Only the owner, or an admin not limited to one client, manages billing',
  'err.only_an_admin_or_the_owner_7':
    'Only an admin or the owner can change the checklist templates',
  'err.only_an_admin_or_the_owner_8': 'Only an admin or the owner can delete a client',
  'err.only_an_admin_or_the_owner_9': 'Only an admin or the owner can export the data',
  'err.only_an_admin_or_the_owner_can':
    'Only an admin or the owner can delete an unsigned snapshot',
  'err.only_an_admin_or_the_owner_can_2':
    'Only an admin or the owner can freeze a point-in-time snapshot',
  'err.only_an_edit_can_be_reverted': 'Only an edit can be reverted',
  'err.only_an_it_glue_or_hudu': 'Only an IT Glue or Hudu export brings files',
  'err.only_an_item_in_a_rack': 'Only a device in a rack can sit in a shelf or drawer',
  'err.only_an_unscoped_admin_or_owner':
    'Only the owner, or an admin not limited to one client, can change the naming scheme',
  'err.only_an_unscoped_admin_or_owner_2':
    'Only the owner, or an admin not limited to one client, can change the report settings',
  'err.only_an_unscoped_admin_or_the':
    'Only the owner, or an admin not limited to one client, can export the full organization archive',
  'err.only_devices_and_cable_runs_listed_on':
    'Only devices and cable runs listed on this work order can be verified here',
  'err.only_its_author_or_a_manager':
    'Only its author or a manager can make an article a draft or publish it',
  'err.only_tester_results_are_previewed_the':
    'Only tester results are previewed; the other kinds are imported directly',
  'err.only_the_note_s_author_or': 'Only the note’s author or an admin can remove it',
  'err.only_the_organization_s_owner_can': 'Only the organization’s owner can request deletion',
  'err.only_the_organization_s_owner_can_2':
    'Only the organization’s owner can cancel a scheduled deletion',
  'err.only_the_owner_agrees_to_the_terms':
    'Only the owner, or an admin not limited to one client, agrees to the terms for the organization',
  'err.only_the_owner_can_transfer_ownership': 'Only the owner can transfer ownership',
  'err.only_the_platform_operator_can_access':
    'Only the platform operator can access platform administration',
  'err.only_whoever_made_the_checklist_or':
    'Only whoever made the checklist or an admin can remove it',
  'err.only_whoever_made_the_work_order':
    'Only whoever made the work order or an admin can remove it',
  'err.only_whoever_saved_the_preset_or': 'Only whoever saved the preset or an admin can change it',
  'err.password_reset_by_email_is_not':
    'Password reset by email is not set up here; ask an admin to set a new password',
  'err.permissions_changed_since_this_request_refresh':
    'Permissions changed since this request; refresh before deciding how to proceed',
  'err.request_body_must_be_json': 'Request body must be JSON',
  'err.request_body_must_be_multipart_form': 'Request body must be multipart form data',
  'err.request_body_must_contain_bytes': 'Request body must contain bytes',
  'err.request_must_originate_from_this_site': 'Request must originate from this site',
  'err.say_which_port_of_the_device': 'Say which port of the device this hangs off',
  'err.send_either_the_session_cookie_or':
    'Send either the session cookie or a bearer token, not both',
  'err.send_the_text_read_off_the':
    'Send the text read off the label, and the confidence it was read with',
  'err.set_your_own_password_to_continue': 'Set your own password to continue',
  'err.sign_in_required': 'Sign in required',
  'err.sign_up_is_not_open_here': 'Sign-up is not open here',
  'err.signed_audit_snapshots_are_locked_and_cannot':
    'Signed audit snapshots are locked and cannot be deleted',
  'err.start_enrollment_first': 'Start enrollment first',
  'err.start_signing_in_again': 'Start signing in again',
  'err.stored_access_codes_do_not_open': 'Stored access codes do not open with the configured key',
  'err.stored_credentials_do_not_open_with':
    'Stored credentials do not open with the configured key',
  'err.stored_logins_kept_changing_while_the_key':
    'Stored logins kept changing while the key was rotated. They all still open. Rotate again to finish.',
  'err.stored_vault_entry_does_not_open':
    'Stored vault entry does not open with the configured key',
  'err.that_address_belongs_to_another_account': 'That address belongs to another account',
  'err.that_checklist_template_no_longer_exists':
    'That checklist template no longer exists; pick another',
  'err.that_code_is_not_right': 'That code is not right',
  'err.that_device_belongs_to_another_client': 'That device belongs to another client',
  'err.that_device_does_not_exist': 'That device does not exist',
  'err.that_device_has_no_numbered_ports': 'That device has no numbered ports',
  'err.that_id_already_belongs_to_something': 'That id already belongs to something else',
  'err.that_photo_does_not_exist': 'That photo does not exist',
  'err.that_photo_is_archived_attach_a': 'That photo is archived; attach a current one',
  'err.that_revision_has_already_been_replaced':
    'That revision has already been replaced; upload onto the current one',
  'err.that_username_is_taken': 'That username is taken',
  'err.that_vlan_is_not_one_of': 'That VLAN is not one of this client’s',
  'err.that_would_hang_the_device_off': 'That would hang the device off itself in a loop',
  'err.the_client_does_not_exist': 'The client does not exist',
  'err.the_client_to_limit_this_account': 'The client to limit this account to does not exist',
  'err.the_credential_key_is_the_platform':
    'The credential key is the platform’s; its operator rotates it',
  'err.the_current_password_is_not_right': 'The current password is not right',
  'err.the_custom_asset_type_changed_reload':
    'The custom asset type changed; reload it before saving',
  'err.the_default_organization_cannot_be_deleted': 'The default organization cannot be deleted',
  'err.the_destination_does_not_exist': 'The destination does not exist',
  'err.the_device_this_hangs_off_does': 'The device this hangs off does not exist',
  'err.the_device_this_hangs_off_must': 'The device this hangs off must be in the same client',
  'err.the_expiry_digest_is_for_staff': 'The expiry digest is for staff accounts',
  'err.the_file_is_already_archived': 'The file is already archived',
  'err.the_file_is_empty': 'The file is empty',
  'err.the_file_is_missing': 'The file is missing',
  'err.the_file_is_not_archived': 'The file is not archived',
  'err.the_file_must_be_a_pdf':
    'The file must be a PDF, a JPEG, PNG, or WebP image, an MP4, MOV, or WebM video, an MP3, M4A, or WAV recording, a text, CSV, JSON, or log file, or a tester or config export (.flw, .cfg, .conf)',
  'err.the_invitation_could_not_be_sent':
    'The invitation could not be sent; check the address and try again',
  'err.the_item_has_no_property': 'The device has no property',
  'err.the_location_must_be_json_with': 'The location must be JSON with a latitude and a longitude',
  'err.the_logo_is_missing': 'The logo is missing',
  'err.the_map_could_not_be_drawn': 'The map could not be drawn right now',
  'err.the_marker_does_not_sit_inside': 'The marker does not sit inside that room’s outline',
  'err.the_new_password_is_the_same': 'The new password is the same as the current one',
  'err.the_one_time_code_seed_is': 'The one-time-code seed is not valid base32',
  'err.the_order_must_list_every_item': 'The order must list every device in the rack exactly once',
  'err.the_owner_cannot_leave_transfer_ownership':
    'The owner cannot leave; transfer ownership on the Accounts page first',
  'err.the_owner_s_account_is_changed': "The owner''s account is changed only by the owner",
  'err.the_owner_s_password_is_changed': "The owner''s password is changed only by the owner",
  'err.the_owner_s_second_factor_is': "The owner''s second factor is removed only by the owner",
  'err.the_owner_s_sessions_are_ended': "The owner''s sessions are ended only by the owner",
  'err.the_owner_s_tokens_are_the': "The owner''s tokens are the owner''s to manage",
  'err.the_password_is_not_right': 'The password is not right',
  'err.the_photo_is_already_archived': 'The photo is already archived',
  'err.the_photo_is_not_archived': 'The photo is not archived',
  'err.the_picture_is_missing': 'The picture is missing',
  'err.the_plans_are_not_configured_on': 'The plans are not configured on this server (PLAN_TIERS)',
  'err.the_property_has_no_client': 'The property has no client',
  'err.the_property_is_already_under_that': 'The property is already under that client',
  'err.the_property_is_not_one_of': "The property is not one of this client''s",
  'err.the_property_is_not_one_of_2': 'The property is not one of this client’s',
  'err.the_replay_outcome_is_unavailable_refresh':
    'The replay outcome is unavailable; refresh before deciding how to proceed',
  'err.the_room_is_already_in_that': 'The room is already in that property',
  'err.the_room_this_run_lands_in': 'The room this run lands in has no client',
  'err.the_sample_client_is_already_here':
    'The sample client is already here; remove it before adding it again',
  'err.the_second_factor_is_already_on':
    'The second factor is already on; turn it off to enroll again',
  'err.the_second_factor_is_already_on_2': 'The second factor is already on',
  'err.the_second_factor_is_not_on': 'The second factor is not on for this account',
  'err.the_shelf_or_drawer_must_be': 'The shelf or drawer must be in the same rack',
  'err.the_signature_is_larger_than_a': 'The signature is larger than a signature can be',
  'err.the_stripe_event_could_not_be': 'The Stripe event could not be read',
  'err.the_stripe_event_is_not_json': 'The Stripe event is not JSON',
  'err.the_stripe_signature_did_not_verify': 'The Stripe signature did not verify',
  'err.the_subscription_has_no_price_at':
    'The subscription has no Price at Stripe; open the billing portal to check it',
  'err.the_subscription_is_already_set_to_end':
    'The subscription is already set to end; it will not renew',
  'err.the_supplier_contact_does_not_exist': 'The supplier contact does not exist',
  'err.the_tags_must_be_a_json': 'The tags must be a JSON array of short labels',
  'err.the_terms_have_changed_since':
    'The terms have changed since this page was opened. Reload it to read the version now in force.',
  'err.the_test_could_not_be_sent': 'The test could not be sent; try again in a moment',
  'err.the_upload_is_larger_than_the': 'The upload is larger than the file limit',
  'err.the_upload_is_larger_than_the_2': 'The upload is larger than the photo limit',
  'err.there_are_no_terms_to_agree_to': 'There are no terms to agree to for this organization',
  'err.this_account_belongs_to_no_organisation': 'This account belongs to no organization',
  'err.this_account_has_no_password_yet_set':
    'This account has no password yet. Set one with Forgot password on the sign-in page, then change the address',
  'err.this_address_already_has_an_account': 'This address already has an account; sign in instead',
  'err.this_address_belongs_to_someone_already':
    'This address belongs to someone already in the organization',
  'err.this_address_is_already_confirmed': 'This address is already confirmed',
  'err.this_address_is_already_invited_send':
    'This address is already invited; send the invitation again from the list',
  'err.this_address_is_no_longer_the': 'This address is no longer the one on the account',
  'err.this_address_is_not_accepted_write':
    'This address is not accepted: write the path without percent-escapes.',
  'err.this_audit_snapshot_has_already_been_signed':
    'This audit snapshot has already been signed off and locked',
  'err.this_edit_was_recorded_before_reverts':
    'This edit was recorded before reverts existed, so the values it replaced are not known',
  'err.this_idempotency_key_belongs_to_a': 'This idempotency key belongs to a different request',
  'err.this_import_was_sent_whole_it': 'This import was sent whole; it takes no more rows',
  'err.this_is_the_installation_s_own':
    'This is the installation’s own organization: it has every feature and no bill',
  'err.this_is_your_only_organisation_leaving':
    'This is your only organization; leaving it would leave your account in none',
  'err.this_link_has_already_been_opened':
    'This link has already been opened, revoked, or has expired',
  'err.this_login_was_sent_by_the':
    'This login was sent by the client for review: accept or reject it instead',
  'err.this_notice_was_already_sent_as':
    'This notice was already sent as it stood before; reload to see it',
  'err.this_organisation_already_has_a_subscription':
    'This organization already has a subscription; change its plan instead',
  'err.this_organization_has_no_subscription_to_cancel':
    'This organization has no subscription to cancel',
  'err.this_organization_has_no_subscription':
    'This organization has no subscription; subscribe first',
  'err.this_organisation_has_no_subscription_to':
    'This organization has no subscription to add a seat to',
  'err.this_organisation_has_not_subscribed_yet':
    'This organization has not subscribed yet; subscribe first',
  'err.this_organization_is_on_that_plan': 'This organization is on that plan already',
  'err.this_subscription_is_set_to_end':
    'This subscription is set to end. Reactivate it first, with Manage billing; then change the plan',
  'err.pay_the_open_bill_first':
    'Pay the open bill first, with Manage billing; then change the plan',
  'err.the_price_shown_is_out_of':
    'The price shown is out of date; look at it again before changing the plan',
  'err.the_seats_or_the_price_changed':
    'The seats or the price changed since they were shown; look at them again before changing the plan',
  'err.this_organization_has_not_granted_active':
    'This organization has not granted active support access',
  'err.this_organization_s_encryption_key_has':
    'This organization’s encryption key has been destroyed',
  'err.this_relationship_already_exists': 'This relationship already exists',
  'err.this_request_has_already_been_answered': 'This request has already been answered or closed',
  'err.this_request_has_no_answer_waiting': 'This request has no answer waiting for review',
  'err.this_request_is_pending_or_its':
    'This request is pending or its outcome is uncertain; refresh before deciding how to proceed',
  'err.this_reset_link_has_expired_or': 'This reset link has expired or was already used',
  'err.this_route_does_not_support_idempotent': 'This route does not support idempotent replay',
  'err.this_route_is_not_available_to': 'This route is not available to API tokens',
  'err.this_step_cannot_be_marked_n': 'This step cannot be marked N/A',
  'err.this_token_is_read_only_a':
    'This token is read-only; a write needs a token with the write scope',
  'err.this_trial_cannot_be_extended_any': 'This trial cannot be extended any more',
  'err.this_was_changed_elsewhere_since_you': 'This was changed elsewhere since you last read it',
  'err.this_work_order_is_already_done': 'This work order is already done',
  'err.too_many_refused_tokens_from_this':
    'Too many refused tokens from this address; try again later',
  'err.unsupported_iso_4217_currency_code': 'Unsupported ISO-4217 currency code',
  'err.use_sign_out_to_end_this': 'Use sign out to end this session',
  'err.write_a_note_before_submitting': 'Write a note before submitting.',
  'err.you_are_already_the_owner': 'You are already the owner',
  'page.accessibility': 'Accessibility',
  'page.back_to_report': 'Back to the report',
  'page.gallery_count': '{count, plural, one {# photo} other {# photos}}',
  'page.gallery_more':
    ' · {count, plural, one {# more is} other {# more are}} in the app but not in this gallery',
  'page.no_photos': 'No photos have been filed at this property yet.',
  'page.oidc_continue': 'Continue to {app}',
  'page.oidc_signing_in': 'Signing in to {app}',
  'page.once_expires': 'This link stops working on {expiresOn} if it is not opened.',
  'page.once_prompt_1':
    'Someone sent you a stored login. It can be shown once: when you press the button, it appears on this page and the link stops working.',
  'page.once_prompt_2':
    'Have somewhere safe to keep it first, such as a password manager — it cannot be shown again.',
  'page.once_show_button': 'Show the login',
  'page.privacy_notice': 'Privacy notice',
  'system.misconfigured': 'The server is misconfigured; check the Worker secrets',
  'system.unexpected': 'Unexpected server error',
  'system.validation_failed': 'Request failed validation',
  'trigger.check_or_not_null':
    'A value is outside what can be stored here. Check the form and try again.',
  'trigger.drop_taken': 'That run already carries a link. Reload to see it.',
  'trigger.duplicate':
    'That would duplicate something already recorded. Reload to see it, then try again.',
  'trigger.foreign_key': 'Something this refers to was removed meanwhile. Reload and try again.',
  'trigger.identifier_format':
    'Short IDs must use uppercase letters, numbers, hyphens or underscores, without spaces.',
  'trigger.identifier_taken':
    'That short ID is already used in this parent. Choose another ID before moving or saving.',
  'trigger.link_port_taken':
    'That port is already taken on that side by another link. Reload to see it, then choose another port.',
} as const;

export type WorkerMessageId = keyof typeof WORKER_EN;
