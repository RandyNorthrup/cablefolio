// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

// English OpenAPI description and summary catalog. Imported only by
// worker/openapi/ so it never enters the SPA bundle.

export const OPENAPI_EN = {
  'openapi.accounts.admin_or_owner_only_every_account':
    'Admin or owner only. Every account’s username, email, role, and profile.',
  'openapi.accounts.admin_or_owner_only_the_organisation':
    'Admin or owner only. The organization’s open invitations, still waiting (open) or past their date (expired), newest first. Accepted and revoked ones are not listed.',
  'openapi.accounts.get_an_account_s_picture': 'Get an account’s picture',
  'openapi.accounts.get_your_organisation': 'Get your organization',
  'openapi.accounts.get_your_own_account': 'Get your own account',
  'openapi.accounts.list_accounts': 'List accounts',
  'openapi.accounts.list_invitations': 'List invitations',
  'openapi.accounts.the_organisation_the_token_or_session':
    'The organization the token or session acts in: its tier (null for the installation’s own organization, which has no tier, no seat cap, every feature, and nothing to pay), when its trial ends, the staff seats it uses (members and open staff invitations; client portal sign-ins are free) of those it may fill (`cap`: a subscription’s paid seats, or the tier’s) and of the most its tier allows (`max`; each null for no cap, as a paid plan has none on staff seats), and its field seats the same way (`field`), the features its tier includes and, for each it lacks, the tier that has it (`availableIn`), its photo and file storage and recycle-bin retention, its subscription (`billing`: whether billing is set up here, where it stands — `trial`, `active`, `grace`, or read-only as `trial_ended`, `overdue`, or `canceled` — Stripe’s status, the interval, the paid seats, the period’s end, the grace period’s end, and the plans Checkout offers), and whether it trusts a Google or Microsoft sign-in’s own second factor. Changing that setting, and Checkout and the billing portal, are a signed-in manager’s, not open to a token.',
  'openapi.accounts.the_picture_s_bytes_cached_for':
    'The picture’s bytes, cached for a year: the app adds the account’s `avatarUpdatedAt` to the URL as `?v=`, so a new picture shows at once. 404 when the account has no picture.',
  'openapi.administration.add_a_webhook': 'Add a webhook',
  'openapi.administration.add_the_sample_client': 'Add the sample client',
  'openapi.administration.admin_or_owner_only_archiving_makes':
    "Admin or owner only. Archiving makes everything under the client or property read-only (every write beneath it is refused with 409 `archived`) and takes it out of the lists, the attention rows, and the Resources tables unless archived records are asked for; it stays in search, the export, and its reports. A property under an archived client cannot be archived or unarchived on its own until the client is back (409). Asking for the state it is already in changes nothing and records nothing. Answers `'{' client '}'` for a client and `'{' property '}'` for a property.",
  'openapi.administration.admin_or_owner_only_the_entry':
    'Admin or owner only. The entry and everything it held are gone for good.',
  'openapi.administration.archive_or_unarchive_a_client_or':
    'Archive or unarchive a client or property',
  'openapi.administration.download_an_account_s_exposure_report':
    'Download an account’s exposure report as CSV',
  'openapi.administration.download_the_audit_log_as_csv': 'Download the audit log as CSV',
  'openapi.administration.edit_a_webhook': 'Edit a webhook',
  'openapi.administration.list_a_webhook_s_recent_deliveries': 'List a webhook’s recent deliveries',
  'openapi.administration.list_the_recycle_bin': 'List the recycle bin',
  'openapi.administration.list_the_secrets_an_account_revealed':
    'List the secrets an account revealed that have not changed since',
  'openapi.administration.list_webhooks': 'List webhooks',
  'openapi.administration.move_a_property_with_everything_in':
    'Move a property, with everything in it, to another client',
  'openapi.administration.move_a_room_with_everything_in':
    'Move a room, with everything in it, to another property',
  'openapi.administration.preview_moving_a_property_to_another':
    'Preview moving a property to another client',
  'openapi.administration.preview_moving_a_room_to_another':
    'Preview moving a room to another property',
  'openapi.administration.purge_a_recycle_bin_entry_now': 'Purge a recycle bin entry now',
  'openapi.administration.puts_back_the_values_an_edit':
    'Puts back the values an edit replaced, through the node’s own edit path, so every rule an edit is held to holds; recorded as its own change, which can be reverted in turn. Refused (400) for a change that is not an edit, for an edit recorded before reverts existed, and when the old values no longer fit the form. A change under a client the account cannot reach is a 404.',
  'openapi.administration.read_the_guided_path_to_a':
    'Read the guided path to a first documented site',
  'openapi.administration.read_the_security_audit_log': 'Read the security audit log',
  'openapi.administration.remove_a_webhook_and_its_deliveries':
    'Remove a webhook and its deliveries',
  'openapi.administration.remove_the_sample_client': 'Remove the sample client',
  'openapi.administration.replace_a_webhook_s_signing_secret': 'Replace a webhook’s signing secret',
  'openapi.administration.restore_a_deleted_node_and_everything':
    'Restore a deleted node and everything its delete took',
  'openapi.administration.revert_an_edit': 'Revert an edit',
  'openapi.administration.send_a_test_ping_to_a': 'Send a test ping to a webhook',
  'openapi.administration.takes_the_role_the_delete_took':
    'Takes the role the delete took: a user may restore anything but a client or a property. Refused (409, with the reason) while the node’s parent is itself gone. Rows whose far end is gone for good or whose place has since been taken, and links or power feeds the rules no longer allow, are left out and counted in `leftOut`; a restored run with a device at both ends makes its link again. One history row.',
  'openapi.administration.whether_a_client_a_property_devices':
    'Whether a client, a property, devices, runs, and a share link exist yet, the sample client left out of every count; the first real client and property; and the sample client while it is there.',
  'openapi.ai_clients.talk_to_the_mcp_server_json':
    'Talk to the MCP server (JSON-RPC over Streamable HTTP)',
  'openapi.annotations.a_note_s_words_never_change':
    'A note’s words never change afterwards. A pinned note is a flag: a banner on its node’s page and on every page below it. Recorded in the node’s history.',
  'openapi.annotations.a_tag_written_to_open_this':
    'A tag written to open this property, room, rack, device, or cable run, or locked so it can no longer be rewritten, named by the serial number it reports. It is a history row and nothing else: nothing about the node changes, and nothing about the tag is kept apart from the history.',
  'openapi.annotations.a_typed_link_from_this_record':
    'A typed link from this record to another the account can reach. A record cannot relate to itself, and the same link twice is refused (409). Recorded in the history at both ends.',
  'openapi.annotations.add_a_note_to_a_node': 'Add a note to a node',
  'openapi.annotations.answers_204_whether_or_not_anyone':
    'Answers 204 whether or not anyone was set.',
  'openapi.annotations.change_a_note_s_level_or': 'Change a note’s level or pin',
  'openapi.annotations.change_a_tag_s_color': 'Change a tag’s color',
  'openapi.annotations.clear_who_is_responsible_for_a': 'Clear who is responsible for a node',
  'openapi.annotations.each_client_and_property_the_account':
    'Each client and property the account can reach, with its address, how many floors, rooms, and devices it holds, and whether it has notes.',
  'openapi.annotations.every_node_the_account_can_reach':
    'Every node the account can reach that has a tag or a responsible person, with both. An account limited to one client sees only that client’s nodes.',
  'openapi.annotations.from_either_end_of_the_link':
    'From either end of the link. Recorded in the history at both ends.',
  'openapi.annotations.get_the_flags_over_a_node': 'Get the flags over a node',
  'openapi.annotations.get_who_is_responsible_for_a': 'Get who is responsible for a node',
  'openapi.annotations.list_a_node_s_notes': 'List a node’s notes',
  'openapi.annotations.list_a_node_s_relationships': 'List a node’s relationships',
  'openapi.annotations.list_a_node_s_tags': 'List a node’s tags',
  'openapi.annotations.list_the_imports_behind_a_record': 'List the imports behind a record',
  'openapi.annotations.list_the_location_cards_of_clients':
    'List the location cards of clients and properties',
  'openapi.annotations.list_the_newest_changes_anywhere': 'List the newest changes anywhere',
  'openapi.annotations.list_the_newest_changes_at_and':
    'List the newest changes at and under a node',
  'openapi.annotations.list_the_tags_and_responsible_person':
    'List the tags and responsible person of every annotated node',
  'openapi.annotations.list_who_can_be_made_responsible':
    'List who can be made responsible for a node',
  'openapi.annotations.newest_first_who_wrote_each_when':
    'Newest first: who wrote each, when, what, its level, and whether it is pinned.',
  'openapi.annotations.only_the_level_and_the_pin':
    'Only the level and the pin change; the words never do. Each change is recorded in the node’s history.',
  'openapi.annotations.put_a_tag_on_a_node': 'Put a tag on a node',
  'openapi.annotations.record_an_nfc_tag_written_or':
    'Record an NFC tag written or locked for a node',
  'openapi.annotations.relate_a_node_to_another_record': 'Relate a node to another record',
  'openapi.annotations.remove_a_note': 'Remove a note',
  'openapi.annotations.remove_a_relationship': 'Remove a relationship',
  'openapi.annotations.search_for_records_a_node_can':
    'Search for records a node can be related to',
  'openapi.annotations.set_who_is_responsible_for_a': 'Set who is responsible for a node',
  'openapi.annotations.take_a_tag_off_a_node': 'Take a tag off a node',
  'openapi.annotations.the_contacts_of_the_node_s':
    'The contacts of the node’s client and its properties, and the accounts that may work on that client: those limited to it and, unless the caller is limited to one client, every unlimited account.',
  'openapi.annotations.the_note_s_author_or_an':
    'The note’s author, or an admin or the owner, only. The history keeps the note’s words.',
  'openapi.annotations.the_person_must_be_one_of':
    'The person must be one of the node’s choices (`GET …/people`). Replaces anyone set before; recorded in the node’s history.',
  'openapi.annotations.the_pinned_notes_on_the_node':
    'The pinned notes on the node and on every node above it, danger first, then warning, then info, newest first within each; and `archived`, the archived client or property the node is or sits under, or null.',
  'openapi.annotations.the_tag_itself_stays_on_any':
    'The tag itself stays, on any other node that carries it. Recorded in the node’s history.',
  'openapi.annotations.the_tag_must_be_on_this':
    'The tag must be on this node. The color belongs to the tag, so it changes on every node of the client that carries it. Answers the node’s tags as they now stand.',
  'openapi.catalogue.a_stockplaceid_of_null_takes_the':
    'A `stockPlaceId` of null takes the device out of stock. A move is a `stock_moved` change in the device’s history naming the place it left and the place it reached; a move to where it already is records nothing. Answers the device’s new `ETag`.',
  'openapi.catalogue.add_a_custom_asset_type': 'Add a custom asset type',
  'openapi.catalogue.add_a_stock_place': 'Add a stock place',
  'openapi.catalogue.admin_or_owner_only_a_name':
    'Admin or owner only. A name another type already has, in any case, is 409. Recorded in the audit log.',
  'openapi.catalogue.admin_or_owner_only_refused_to':
    'Admin or owner only; refused to an account limited to one client. A name another place already has, in any case, is 409. Recorded in the audit log.',
  'openapi.catalogue.admin_or_owner_only_refused_to_2':
    'Admin or owner only; refused to an account limited to one client. The devices in it come out of stock; none of them is deleted. Recorded in the audit log.',
  'openapi.catalogue.admin_or_owner_only_rename_it':
    'Admin or owner only. Rename it, archive it, or change its fields. A name another type already has is 409; so is a field change that values already stored under a type in use would no longer fit (add optional fields, rename labels, or add choices instead). Recorded in the audit log.',
  'openapi.catalogue.anyone_signed_in_may_save_one':
    'Anyone signed in may save one. `details` is checked against the schema of the preset’s own type (400 naming the field that does not fit), and `layout` is the optional face layout. A name already taken, in any case, is 409. Recorded in the audit log (`preset_created`).',
  'openapi.catalogue.download_the_presets_as_a_library': 'Download the presets as a library file',
  'openapi.catalogue.edit_a_custom_asset_type': 'Edit a custom asset type',
  'openapi.catalogue.edit_a_device_preset': 'Edit a device preset',
  'openapi.catalogue.edit_a_stock_place': 'Edit a stock place',
  'openapi.catalogue.every_device_model_preset_by_name':
    'Every device model preset, by name without regard to case.',
  'openapi.catalogue.get_a_preset_s_product_picture': 'Get a preset’s product picture',
  'openapi.catalogue.import_a_preset_library_file': 'Import a preset library file',
  'openapi.catalogue.list_the_custom_asset_types': 'List the custom asset types',
  'openapi.catalogue.list_the_device_presets': 'List the device presets',
  'openapi.catalogue.list_the_stock_places_and_the':
    'List the stock places and the devices in them',
  'openapi.catalogue.open_to_any_account_cached_for':
    'Open to any account. Cached for good: a new upload changes the preset’s `pictureUpdatedAt`, which the app puts in the address it reads the picture from.',
  'openapi.catalogue.put_a_device_in_a_stock': 'Put a device in a stock place or take it out',
  'openapi.catalogue.remove_a_device_preset': 'Remove a device preset',
  'openapi.catalogue.remove_a_preset_s_product_picture': 'Remove a preset’s product picture',
  'openapi.catalogue.remove_a_stock_place': 'Remove a stock place',
  'openapi.catalogue.save_a_device_as_a_preset': 'Save a device as a preset',
  'openapi.catalogue.save_a_device_preset': 'Save a device preset',
  'openapi.catalogue.takes_only_what_a_model_has':
    'Takes only what a model has: the type, make, model, height, details, and extras, never the device’s name, serial, addresses, firmware, or credentials. A name already taken, in any case, is 409. Recorded in the audit log (`preset_created`).',
  'openapi.catalogue.the_account_s_custom_asset_layouts':
    'The account’s custom asset layouts: named sets of fields for devices (`item`) or property records (`record`).',
  'openapi.catalogue.the_account_s_stock_places_warehouses':
    'The account’s stock places (warehouses, vans, shelves) and every device sitting in one, each with the client and property it belongs to. Open to every account, including one limited to a client, whose `items` hold that client’s devices alone.',
  'openapi.catalogue.upload_a_preset_s_product_picture': 'Upload a preset’s product picture',
  'openapi.catalogue.whoever_may_change_the_preset_404':
    'Whoever may change the preset. 404 when it has no picture.',
  'openapi.catalogue.whoever_saved_it_or_an_admin':
    'Whoever saved it, or an admin or the owner. `details` is re-checked against its type; `layout` sets the face layout or, with null, clears it. A name already taken, in any case, is 409. Recorded in the audit log (`preset_edited`).',
  'openapi.catalogue.whoever_saved_it_or_an_admin_2':
    'Whoever saved it, or an admin or the owner. No device changes: none records which preset it came from. Recorded in the audit log (`preset_removed`).',
  'openapi.checklists.a_client_account_raises_one_on':
    'A client account raises one on its own client; the team may raise one on a client’s behalf. A property named must be the client’s own. Recorded in the history of the property, or of the client when none is named.',
  'openapi.checklists.a_percentage_rounded_down_and_the':
    'A percentage, rounded down, and the checks it is the mean of: an address, a contact, access notes, rooms and devices recorded; devices’ serials, MACs, photos, and places; runs’ cable IDs, lengths, far ends, and tests; rooms drawn on a floor plan. A check with nothing to be about is left out. Refused to a client account.',
  'openapi.checklists.add_a_line_to_a_work': 'Add a line to a work order',
  'openapi.checklists.add_a_step_to_a_checklist': 'Add a step to a checklist',
  'openapi.checklists.admin_or_owner_only_the_sign':
    'Admin or owner only. The sign-off stays in the record, stamped with who re-opened it, when, and why; the checklist or work order can be edited again. Refused (409) when it was already re-opened. Recorded in the property’s history.',
  'openapi.checklists.answer_close_or_reopen_a_service':
    'Answer, close, or reopen a service request',
  'openapi.checklists.answers_an_etag_carrying_the_template':
    'Answers an `ETag` carrying the template’s `updatedAt`, for `If-Match` on a later write.',
  'openapi.checklists.change_or_tick_a_work_order': 'Change or check a work order line',
  'openapi.checklists.change_tick_or_reopen_a_checklist':
    'Change, check, or reopen a checklist step',
  'openapi.checklists.complete_a_work_order': 'Complete a work order',
  'openapi.checklists.create_a_checklist_on_a_property': 'Create a checklist on a property',
  'openapi.checklists.create_a_checklist_template': 'Create a checklist template',
  'openapi.checklists.create_a_work_order_on_a': 'Create a work order on a property',
  'openapi.checklists.delete_a_checklist_and_its_steps': 'Delete a checklist and its steps',
  'openapi.checklists.delete_a_checklist_template': 'Delete a checklist template',
  'openapi.checklists.delete_a_work_order_and_its': 'Delete a work order and its lines',
  'openapi.checklists.download_a_drawn_signature': 'Download a drawn signature',
  'openapi.checklists.edit_a_checklist_template': 'Edit a checklist template',
  'openapi.checklists.edit_a_work_order': 'Edit a work order',
  'openapi.checklists.finish_the_audit_walk': 'Finish the audit walk',
  'openapi.checklists.get_a_checklist_template': 'Get a checklist template',
  'openapi.checklists.get_a_checklist_with_its_steps': 'Get a checklist with its steps',
  'openapi.checklists.get_a_property_s_audit_walk': 'Get a property’s audit walk',
  'openapi.checklists.get_a_work_order_with_its': 'Get a work order with its lines',
  'openapi.checklists.list_a_client_s_service_requests': 'List a client’s service requests',
  'openapi.checklists.list_a_property_s_checklists': 'List a property’s checklists',
  'openapi.checklists.list_a_property_s_work_orders': 'List a property’s work orders',
  'openapi.checklists.list_the_checklist_templates': 'List the checklist templates',
  'openapi.checklists.newest_first_each_with_the_property':
    'Newest first, each with the property it names (by its name as it is now), who raised it, its state, and the team’s response. A client account reads its own client’s.',
  'openapi.checklists.oldest_first_each_with_how_many':
    'Oldest first, each with how many steps are done, how many are N/A, the total, and when it was signed off.',
  'openapi.checklists.oldest_first_each_with_how_many_2':
    'Oldest first, each with how many of its lines are done, the total, and when it was signed off.',
  'openapi.checklists.plan_a_job_on_a_property': 'Plan a job on a property from a gallery template',
  'openapi.checklists.puts_the_template_s_rack_in':
    'Puts the template’s rack in the room named (which must be on the property), adds the template’s devices to it as planned, makes its checklist, and creates one work order listing every device and the checklist. Recorded in the property’s history.',
  'openapi.checklists.raise_a_service_request': 'Raise a service request',
  'openapi.checklists.re_open_a_signed_checklist_or': 'Re-open a signed checklist or work order',
  'openapi.checklists.recorded_in_the_property_s_history': 'Recorded in the property’s history.',
  'openapi.checklists.refused_409_when_no_audit_is':
    'Refused (409) when no audit is under way. The property’s history records how many nodes were seen and how many were not.',
  'openapi.checklists.refused_to_a_client_account_the':
    'Refused to a client account: the team answers and closes a request. Closing stamps `closedAt` and reopening clears it. A new state or response is recorded in the history of the property, or of the client when none is named.',
  'openapi.checklists.remove_a_checklist_step': 'Remove a checklist step',
  'openapi.checklists.remove_a_work_order_line': 'Remove a work order line',
  'openapi.checklists.rename_a_checklist': 'Rename a checklist',
  'openapi.checklists.score_how_completely_a_property_is':
    'Score how completely a property is documented',
  'openapi.checklists.sign_a_checklist_off': 'Sign a checklist off',
  'openapi.checklists.sign_a_work_order_off': 'Sign a work order off',
  'openapi.checklists.stamp_a_node_seen_on_the': 'Stamp a node seen on the audit walk',
  'openapi.checklists.start_an_audit_walk': 'Start an audit walk',
  'openapi.checklists.template_is_one_of_the_account':
    '`template` is one of the account’s templates by id, `custom` for a list written from scratch, or a seeded template’s key; the template’s steps are copied in. A template that no longer exists is refused. Recorded in the property’s history.',
  'openapi.checklists.the_account_s_templates_in_the':
    'The account’s templates in the order the picker shows them: the seeded ones first, then by name. Readable by every account that makes checklists, one limited to a client included.',
  'openapi.checklists.the_image_a_signer_drew_a':
    'The image a signer drew. A typed sign-off has none (404). Answers 304 to a matching `If-None-Match`.',
  'openapi.checklists.the_latest_audit_when_it_started':
    'The latest audit (when it started, who started it, when it finished) and every room, rack, device on site, and cable run of the property in walking order, each with when and by whom it was last seen.',
  'openapi.checklists.the_list_its_steps_in_order':
    'The list, its steps in order, every customer sign-off it has had (the standing one first), and the property’s path. A client’s portal account gets each step without its note, as the client’s copy of the report has none. Answers an `ETag` carrying the list’s `updatedAt`, for `If-Match` on a later write.',
  'openapi.checklists.the_order_its_lines_each_with':
    'The order, its lines (each with its subject as it is now), the material list worked out from them, every customer sign-off it has had, and the property’s path. Answers an `ETag` carrying the order’s `updatedAt`, for `If-Match` on a later write.',
  'openapi.clients.admin_or_owner_only_moves_the':
    'Admin or owner only. Moves the client and its tree to the recycle bin. Refused (409) while an account is limited to this client.',
  'openapi.clients.answers_an_etag_carrying_the_client':
    'Answers an `ETag` carrying the client’s `updatedAt`, for `If-Match` on a later write.',
  'openapi.clients.count_what_a_delete_would_remove': 'Count what a delete would remove',
  'openapi.clients.create_a_client': 'Create a client',
  'openapi.clients.create_a_property_from_a_gallery': 'Create a property from a gallery template',
  'openapi.clients.create_a_property_under_a_client': 'Create a property under a client',
  'openapi.clients.delete_a_client_and_everything_under': 'Delete a client and everything under it',
  'openapi.clients.edit_a_client': 'Edit a client',
  'openapi.clients.every_client_the_account_can_reach':
    'Every client the account can reach, each with a summary of its properties. A client-scoped account sees only its own client.',
  'openapi.clients.every_property_room_rack_device_and':
    'Every property, room, rack, device, and drop, nested, with the client’s port groups and switch stacks.',
  'openapi.clients.get_a_client_with_its_properties': 'Get a client with its properties',
  'openapi.clients.get_the_client_s_whole_tree': 'Get the client’s whole tree',
  'openapi.clients.list_clients': 'List clients',
  'openapi.clients.refused_to_a_client_scoped_account':
    'Refused to a client-scoped account: a client is a global namespace.',
  'openapi.clients.the_property_with_the_details_given':
    'The property with the details given, and the template’s rooms, its rack holding the template’s device set (named and sized, no make, model, address, or serial), its VLAN table (tags, names, and purposes; no subnets), and its checklist, copied into the account’s checklist templates the first time it is used. Recorded once in the property’s history.',
  'openapi.devices.a_copy_beside_the_original_with':
    'A copy beside the original with what its shelf or drawer holds, under a fresh name; no photos or links.',
  'openapi.devices.delete_a_device': 'Delete a device',
  'openapi.devices.duplicate_a_device': 'Duplicate a device',
  'openapi.devices.edit_a_device': 'Edit a device',
  'openapi.devices.every_make_already_recorded_on_a':
    'Every make already recorded on a device or a preset, deduplicated without regard to case and sorted, for the make field’s suggestions.',
  'openapi.devices.get_a_device': 'Get a device',
  'openapi.devices.held_to_the_same_rules_as':
    'Held to the same rules as a new device: `details` re-validated against the type, distinct MAC addresses, a shelf or port parent it may use, and room at the rack’s rear for a rear or full-depth device. A blank name gets the next generated one. Links and power feeds the changed device can no longer keep are removed and counted (`brokenLinks`, `brokenFeeds`).',
  'openapi.devices.list_the_manufacturers_already_recorded':
    'List the manufacturers already recorded',
  'openapi.devices.move_a_device': 'Move a device',
  'openapi.devices.moves_the_device_and_whatever_its':
    'Moves the device, and whatever its shelf or drawer holds, to the recycle bin.',
  'openapi.devices.to_a_room_or_to_a':
    'To a room, or to a rack (optionally inside one of its shelves or drawers) in the same property. Links the new place no longer allows are removed and counted (`brokenLinks`); `resetPorts: true` also clears the port labels.',
  'openapi.devices.with_the_path_down_to_it':
    'With the path down to it, and whether hidden credentials are stored for it (never the values). Answers an `ETag` carrying the device’s `updatedAt`, for `If-Match` on a later write.',
  'openapi.document.a_personal_api_token_made_under':
    'A personal API token, made under Settings → API tokens.',
  'openapi.document.a_refusal_400_invalid_401_not':
    'A refusal: 400 invalid, 401 not signed in or a bad token, 403 not allowed (a read token writing, a role check, a client account), 404 not found, 409 conflict, 412 stale, 413 too large, 429 too many requests, 5xx a failure.',
  'openapi.document.a_stable_machine_readable_code': 'A stable, machine-readable code.',
  'openapi.document.on_a_400_validation_failed_each':
    'On a 400 `validation_failed`: each field that was refused, and why.',
  'openapi.document.on_a_412_stale_the_record': 'On a 412 `stale`: the record as it now stands.',
  'openapi.document.the_body_of_every_refusal': 'The body of every refusal.',
  'openapi.document.the_request_s_id_the_same':
    'The request’s id: the same as the `X-Request-Id` header and the log line.',
  'openapi.document.the_signed_in_app_s_session':
    'The signed-in app’s session cookie; a write must also come from the same site.',
  'openapi.document.what_went_wrong_in_words_a': 'What went wrong, in words a person can read.',
  'openapi.drops.answers_an_etag_carrying_the_pathway':
    'Answers an `ETag` carrying the pathway’s `updatedAt`, for `If-Match` on a later write.',
  'openapi.drops.answers_the_run_s_remaining_readings':
    'Answers the run’s remaining readings and the run.',
  'openapi.drops.body_a_json_object_dropid_the':
    "Body: a JSON object `'{' dropId '}'`, the id of the cable run to add. The run must be in the pathway’s own property.",
  'openapi.drops.create_a_pathway_in_a_property': 'Create a pathway in a property',
  'openapi.drops.delete_a_cable_drop': 'Delete a cable run',
  'openapi.drops.delete_a_pathway': 'Delete a pathway',
  'openapi.drops.delete_a_tester_reading': 'Delete a tester reading',
  'openapi.drops.edit_a_cable_drop': 'Edit a cable run',
  'openapi.drops.edit_a_pathway': 'Edit a pathway',
  'openapi.drops.every_conduit_tray_and_other_pathway':
    'Every conduit, tray, and other pathway of the property, with the runs it carries.',
  'openapi.drops.get_a_cable_drop': 'Get a cable run',
  'openapi.drops.get_a_pathway_with_the_runs': 'Get a pathway with the runs it carries',
  'openapi.drops.held_to_the_same_rules_as':
    'Held to the same rules as a new run: both ends in the property on free ports, an allowed link, and a typed cable ID unused in the property (409); a blank cable ID is generated again. A test verdict changed by hand is refused (400) once the run has tester readings. `lengthFromPlan: true` records the new length as taken from the floor plan.',
  'openapi.drops.list_a_property_s_pathways': 'List a property’s pathways',
  'openapi.drops.list_a_run_s_tester_readings': 'List a run’s tester readings',
  'openapi.drops.moves_the_run_to_the_recycle':
    'Moves the run to the recycle bin; the link it stood for goes with it.',
  'openapi.drops.record_a_tester_reading': 'Record a tester reading',
  'openapi.drops.take_a_run_out_of_a': 'Take a run out of a pathway',
  'openapi.drops.the_run_s_own_test_verdict':
    'The run’s own test verdict follows its latest reading, so the reply carries the run as well as its readings.',
  'openapi.drops.thread_a_run_through_a_pathway': 'Thread a run through a pathway',
  'openapi.drops.with_the_names_of_both_ends':
    'With the names of both ends, the path down to it, its tester readings (newest first), and the pathways it threads. Answers an `ETag` carrying the run’s `updatedAt`, for `If-Match` on a later write.',
  'openapi.knowledge.a_title_a_markdown_body_and':
    'A title, a Markdown body, and the template it began as. Recorded in the node’s history (`article_added`).',
  'openapi.knowledge.add_a_contact_to_a_client': 'Add a contact to a client or a property',
  'openapi.knowledge.add_a_record_to_a_client': 'Add a record to a client',
  'openapi.knowledge.add_a_record_to_a_property': 'Add a record to a property',
  'openapi.knowledge.add_a_service_entry_to_a': 'Add a service entry to a device',
  'openapi.knowledge.add_an_article_to_a_client': 'Add an article to a client or a property',
  'openapi.knowledge.answers_an_etag_carrying_the_article':
    'Answers an `ETag` carrying the article’s `updatedAt`, for `If-Match` on a later write.',
  'openapi.knowledge.answers_an_etag_carrying_the_entry':
    'Answers an `ETag` carrying the entry’s `updatedAt`, for `If-Match` on a later write.',
  'openapi.knowledge.answers_an_etag_carrying_the_record':
    'Answers an `ETag` carrying the record’s `updatedAt`, for `If-Match` on a later write.',
  'openapi.knowledge.any_of_its_fields_closing_an':
    'Any of its fields. Closing an open deficiency is `\'{\' "status": "closed" \'}\'`, which takes the device off the “Needs attention” list. Recorded field by field in the device’s history (`service_edited`).',
  'openapi.knowledge.any_of_its_fields_marking_it':
    'Any of its fields; marking it preferred clears the others. Recorded field by field in the node’s history (`contact_edited`).',
  'openapi.knowledge.any_of_its_fields_recorded_field':
    'Any of its fields. Recorded field by field in the history of its property, or of its client for a client-level record (`record_edited`).',
  'openapi.knowledge.download_an_article_as_a_pdf': 'Download an article as a PDF',
  'openapi.knowledge.edit_a_contact': 'Edit a contact',
  'openapi.knowledge.edit_a_record': 'Edit a record',
  'openapi.knowledge.edit_a_service_entry': 'Edit a service entry',
  'openapi.knowledge.edit_an_article': 'Edit an article',
  'openapi.knowledge.get_a_record': 'Get a record',
  'openapi.knowledge.get_a_service_entry': 'Get a service entry',
  'openapi.knowledge.get_an_article_body_included': 'Get an article, body included',
  'openapi.knowledge.knowledge_base_article_summaries_everything_but':
    'Knowledge-base article summaries (everything but the body), newest edit first. A client’s list is its client-level articles; a property’s is its own.',
  'openapi.knowledge.list_a_client_s_or_a': 'List a client’s or a property’s contacts',
  'openapi.knowledge.list_a_client_s_or_a_2': 'List a client’s or a property’s articles',
  'openapi.knowledge.list_a_client_s_records': 'List a client’s records',
  'openapi.knowledge.list_a_device_s_service_history': 'List a device’s service history',
  'openapi.knowledge.list_a_property_s_records': 'List a property’s records',
  'openapi.knowledge.list_an_article_s_reviews': 'List an article’s reviews',
  'openapi.knowledge.mark_an_article_reviewed': 'Mark an article reviewed',
  'openapi.knowledge.marking_the_new_contact_preferred_clears':
    'Marking the new contact preferred clears the others. Recorded in the node’s history (`contact_added`).',
  'openapi.knowledge.newest_first_who_marked_it_reviewed':
    'Newest first: who marked it reviewed, when, the next review-by date they set, and their note. A draft answers 404 to anyone but its author and managers.',
  'openapi.knowledge.recorded_in_the_client_s_history':
    'Recorded in the client’s history (`record_added`).',
  'openapi.knowledge.recorded_in_the_device_s_history':
    'Recorded in the device’s history (`service_removed`).',
  'openapi.knowledge.recorded_in_the_history_of_its':
    'Recorded in the history of its property, or of its client for a client-level record (`record_removed`).',
  'openapi.knowledge.recorded_in_the_node_s_history':
    'Recorded in the node’s history (`contact_removed`).',
  'openapi.knowledge.recorded_in_the_node_s_history_2':
    'Recorded in the node’s history (`article_removed`).',
  'openapi.knowledge.recorded_in_the_property_s_history':
    'Recorded in the property’s history (`record_added`).',
  'openapi.knowledge.records_the_review_and_sets_the':
    'Records the review and sets the article’s next review-by date (or clears it); recorded in the node’s history. A draft answers 404 to anyone but its author and managers.',
  'openapi.knowledge.remove_a_contact': 'Remove a contact',
  'openapi.knowledge.remove_a_record': 'Remove a record',
  'openapi.knowledge.remove_a_service_entry': 'Remove a service entry',
  'openapi.knowledge.remove_an_article': 'Remove an article',
  'openapi.knowledge.the_client_level_expiring_records_certificates':
    'The client-level expiring records (certificates, domains, licenses, contracts, warranties, zones), the soonest to expire first. A property’s own records are listed under the property.',
  'openapi.knowledge.the_entry_records_who_added_it':
    'The entry records who added it. Recorded in the device’s history (`service_added`); an open deficiency puts the device on the “Needs attention” list.',
  'openapi.knowledge.the_expiring_records_certificates_domains_licenses':
    'The expiring records (certificates, domains, licenses, contracts, warranties, zones) that belong to this property, the soonest to expire first.',
  'openapi.knowledge.the_preferred_contact_first_then_the':
    'The preferred contact first, then the rest in their order.',
  'openapi.knowledge.the_title_the_body_or_the':
    'The title, the body, or the template. Recorded field by field in the node’s history (`article_edited`).',
  'openapi.knowledge.visits_inspections_repairs_and_deficiencies_found':
    'Visits, inspections, repairs, and deficiencies found, the most recent work first.',
  'openapi.links.a_bond_of_a_device_s':
    'A bond of a device’s ports, or a mirror of source ports to a monitor port. The shared rules decide; a refusal (400) names the rule. Recorded in the device’s history.',
  'openapi.links.changes_the_label_status_and_notes':
    'Changes the label, status, and notes, and on a direct link its cable, color, length, and test. On a link carried by a run those cable fields are the run’s, so setting one is refused (400): edit the run. Recorded in the history of both devices.',
  'openapi.links.edit_a_link': 'Edit a link',
  'openapi.links.every_feed_with_both_devices_named':
    'Every feed, with both devices named and the path down to where each sits.',
  'openapi.links.every_port_to_port_link_between':
    'Every port-to-port link between the client’s devices.',
  'openapi.links.its_outlet_is_free_again': 'Its outlet is free again.',
  'openapi.links.its_ports_and_the_run_it':
    'Its ports, and the run it was made over, are free again.',
  'openapi.links.link_two_devices': 'Link two devices',
  'openapi.links.list_a_client_s_lag_and': 'List a client’s LAG and mirror groups',
  'openapi.links.list_a_client_s_links': 'List a client’s links',
  'openapi.links.list_a_client_s_power_feeds': 'List a client’s power feeds',
  'openapi.links.list_a_client_s_switch_stacks': 'List a client’s switch stacks',
  'openapi.links.make_a_lag_or_mirror_group': 'Make a LAG or mirror group',
  'openapi.links.make_a_switch_stack': 'Make a switch stack',
  'openapi.links.plug_a_device_into_an_outlet': 'Plug a device into an outlet',
  'openapi.links.remove_a_lag_or_mirror_group': 'Remove a LAG or mirror group',
  'openapi.links.remove_a_link': 'Remove a link',
  'openapi.links.remove_a_switch_stack': 'Remove a switch stack',
  'openapi.links.rename_a_switch_stack_and_replace':
    'Rename a switch stack and replace its members',
  'openapi.links.takes_the_switches_out_of_the':
    'Takes the switches out of the stack; the switches themselves stay.',
  'openapi.links.the_body_is_the_whole_stack':
    'The body is the whole stack again. Recorded in the history of every switch it named before or names now.',
  'openapi.links.the_feed_this_device_draws_from':
    'The feed this device draws from (null when none) and, for a power source, every outlet with what it feeds.',
  'openapi.links.the_shared_link_rules_decide_a':
    'The shared link rules decide; a refusal (400) names the rule. Refused (409) when either device sits in an archived property. A link made over a cable run (`dropId`) gives an active run the link’s devices as its ends where it had a room or no end, so the run says where it goes; a run that cannot take those ends refuses the link.',
  'openapi.links.the_source_is_a_ups_pdu':
    'The source is a UPS, PDU, or power strip. The shared rules decide: a refusal names the rule (400), or answers 409 when the outlet or the device is already fed, or when either device sits in an archived property.',
  'openapi.links.the_whole_stack_its_name_and':
    'The whole stack, its name and its member switches in order. The shared rules decide; a refusal (400) names the rule. Recorded in the history of every switch in it.',
  'openapi.links.unplug_a_power_feed': 'Unplug a power feed',
  'openapi.links.what_feeds_a_device_and_what': 'What feeds a device, and what its outlets feed',
  'openapi.network.add_a_vlan_to_a_client': 'Add a VLAN to a client or a property',
  'openapi.network.add_a_wireless_network_to_a': 'Add a wireless network to a client',
  'openapi.network.add_an_isp_circuit_to_a': 'Add an ISP circuit to a client',
  'openapi.network.any_of_its_fields_an_ssid':
    'Any of its fields. An SSID the client already has, in any case, is 409; a VLAN not of the client’s own is 400. Recorded field by field in the client’s history (`wlan_edited`).',
  'openapi.network.any_of_its_fields_moving_it':
    'Any of its fields; moving it onto an address already reserved on that subnet is 409. Recorded field by field (`reservation_edited`).',
  'openapi.network.any_of_its_fields_moving_the':
    'Any of its fields; moving the tag onto one already in scope is 409. Recorded field by field (`vlan_edited`) on the property for its own row, on the client for a shared one.',
  'openapi.network.any_of_its_fields_recorded_field':
    'Any of its fields. Recorded field by field in the client’s history (`circuit_edited`).',
  'openapi.network.by_provider': 'By provider.',
  'openapi.network.by_ssid': 'By SSID.',
  'openapi.network.edit_a_vlan': 'Edit a VLAN',
  'openapi.network.edit_a_wireless_network': 'Edit a wireless network',
  'openapi.network.edit_an_address_reservation': 'Edit an address reservation',
  'openapi.network.edit_an_isp_circuit': 'Edit an ISP circuit',
  'openapi.network.first_takes_it_off_every_access':
    'First takes it off every access point that broadcast it and every wireless port that joined it. Recorded in the client’s history (`wlan_removed`).',
  'openapi.network.for_a_client_every_vlan_it':
    'For a client, every VLAN it has: the rows the whole client shares first, then each property’s own. For a property, the table that applies there: the client’s shared rows, then the property’s own, by tag.',
  'openapi.network.get_a_subnet_s_address_space': 'Get a subnet’s address space',
  'openapi.network.get_a_vlan': 'Get a VLAN',
  'openapi.network.get_a_wireless_network': 'Get a wireless network',
  'openapi.network.get_an_isp_circuit': 'Get an ISP circuit',
  'openapi.network.list_a_client_s_isp_circuits': 'List a client’s ISP circuits',
  'openapi.network.list_a_client_s_wireless_networks': 'List a client’s wireless networks',
  'openapi.network.list_the_vlans_of_a_client': 'List the VLANs of a client or a property',
  'openapi.network.on_a_client_a_row_the':
    'On a client, a row the whole client shares; on a property, a row of that property alone. A tag already in scope is 409: a property cannot hold a tag twice or one its client shares, and a client cannot share a tag one of its properties holds. Recorded in the node’s history (`vlan_added`).',
  'openapi.network.recorded_in_the_client_s_history':
    'Recorded in the client’s history (`circuit_added`).',
  'openapi.network.recorded_in_the_history_of_the':
    'Recorded in the history of the VLAN’s client or property (`reservation_removed`).',
  'openapi.network.recorded_vlan_removed_on_the_property':
    'Recorded (`vlan_removed`) on the property for its own row, on the client for a shared one.',
  'openapi.network.release_an_address_reservation': 'Release an address reservation',
  'openapi.network.remove_a_vlan': 'Remove a VLAN',
  'openapi.network.remove_a_wireless_network': 'Remove a wireless network',
  'openapi.network.remove_an_isp_circuit': 'Remove an ISP circuit',
  'openapi.network.reserve_an_address_on_a_subnet': 'Reserve an address on a subnet',
  'openapi.network.sets_an_address_aside_a_mac':
    'Sets an address aside; a MAC makes it a DHCP reservation. An address already reserved on that subnet is 409. Recorded in the history of the VLAN’s client or property (`reservation_added`).',
  'openapi.network.the_band_and_security_come_from':
    'The band and security come from fixed lists; the VLAN is one of the client’s own or null (400 otherwise). An SSID the client already has, in any case, is 409. Recorded in the client’s history (`wlan_added`).',
  'openapi.network.the_wan_links_that_named_it':
    'The WAN links that named it keep their own addresses: the service has gone, not the link. Recorded in the client’s history (`circuit_removed`).',
  'openapi.network.worked_out_on_every_read_one':
    'Worked out on every read: one block per address family with what holds each address (the gateway, the devices, the WAN links, the reservations), how many addresses the block holds and how many are in use, which fall inside the DHCP range, and the addresses that fit none of its subnets; with the subnet’s reservations.',
  'openapi.photos_files.admin_or_owner_only_only_an':
    'Admin or owner only. Only an archived photo can be deleted (409 for a current one); its image and thumbnail go with it.',
  'openapi.photos_files.admin_or_owner_only_only_an_2':
    'Admin or owner only. Only an archived file can be deleted (409 for a current one); its bytes go with it.',
  'openapi.photos_files.archive_a_file': 'Archive a file',
  'openapi.photos_files.archive_a_photo': 'Archive a photo',
  'openapi.photos_files.archived_files_too_a_pdf_or':
    'Archived files too. A PDF or an image is served inline; anything else as a download named as it was uploaded, with `nosniff`. Answers an `ETag`; a matching `If-None-Match` is answered 304 with no body.',
  'openapi.photos_files.archived_photos_too_answers_an_etag':
    'Archived photos too. Answers an `ETag`; a matching `If-None-Match` is answered 304 with no body.',
  'openapi.photos_files.change_a_file_s_title_or': 'Change a file’s title or kind',
  'openapi.photos_files.change_a_photo_s_caption': 'Change a photo’s caption',
  'openapi.photos_files.count_and_size_a_property_s':
    'Count and size a property’s photos and files',
  'openapi.photos_files.delete_an_archived_file_for_good': 'Delete an archived file for good',
  'openapi.photos_files.delete_an_archived_photo_for_good': 'Delete an archived photo for good',
  'openapi.photos_files.download_a_file': 'Download a file',
  'openapi.photos_files.download_a_photo_s_image': 'Download a photo’s image',
  'openapi.photos_files.download_a_photo_s_thumbnail': 'Download a photo’s thumbnail',
  'openapi.photos_files.download_a_property_s_photos_and':
    'Download a property’s photos and files as one zip',
  'openapi.photos_files.every_current_photo_under_the_property':
    'Every current photo under the property in the order it was taken (the camera’s date, else the upload time, as `at`), each with the node it hangs off and the room it sits under. `omitted` counts the older ones left out past the timeline’s limit.',
  'openapi.photos_files.get_a_property_s_photo_timeline': 'Get a property’s photo timeline',
  'openapi.photos_files.list_a_node_s_files': 'List a node’s files',
  'openapi.photos_files.list_a_node_s_photos': 'List a node’s photos',
  'openapi.photos_files.list_every_archived_photo_under_a':
    'List every archived photo under a client',
  'openapi.photos_files.list_the_revisions_a_plan_replaced': 'List the revisions a plan replaced',
  'openapi.photos_files.newest_first_each_saying_whether_its':
    'Newest first, each saying whether its node still exists to restore it to.',
  'openapi.photos_files.newest_first_the_current_revision_itself':
    'Newest first; the current revision itself is left out.',
  'openapi.photos_files.records_who_archived_it_when_and':
    'Records who archived it, when, and why, with the node’s name and path. Refused (409) when it is already archived or its node is gone.',
  'openapi.photos_files.refused_409_when_the_file_is':
    'Refused (409) when the file is not archived or its node no longer exists.',
  'openapi.photos_files.refused_409_when_the_photo_is':
    'Refused (409) when the photo is not archived or its node no longer exists.',
  'openapi.photos_files.restore_an_archived_file': 'Restore an archived file',
  'openapi.photos_files.restore_an_archived_photo': 'Restore an archived photo',
  'openapi.photos_files.the_current_files_on_a_client':
    'The current files on a client, property, room, rack, device, or cable run; with `archived=1`, its archived ones (who, when, why, and the node’s name and path).',
  'openapi.photos_files.the_current_photos_on_a_client':
    'The current photos on a client, property, room, rack, device, or cable run; with `archived=1`, its archived ones (who, when, why, and the node’s name and path).',
  'openapi.photos_files.upload_a_file': 'Upload a file',
  'openapi.photos_files.upload_a_new_revision_of_a': 'Upload a new revision of a plan',
  'openapi.photos_files.upload_a_photo': 'Upload a photo',
  'openapi.plans.a_device_marker_dragged_into_another':
    'A device marker dragged into another room’s outline moves its device there. Redrawing or relinking a room outline re-checks every marker on the floor: `rehomed` counts the devices moved into the room their marker now sits in, `held` those left where they were because their short ID is taken in that room.',
  'openapi.plans.a_linked_node_must_be_in':
    'A linked node must be in the floor’s property, named by both a type and an id or by neither. A marker with no node of its own, dropped inside a room outline, creates a device in that room (an outlet for the outlet marker, or the `createType` given) and links to it; a device marker inside a room outline moves its device into that room. `roomId` picks the room where outlines overlap. A punch marker may name one step of the property’s own checklists. The reply carries `shape` alone; `rehomed` and `held` are absent and read as 0.',
  'openapi.plans.add_a_floor_to_a_property': 'Add a floor to a property',
  'openapi.plans.delete_a_floor_and_its_shapes': 'Delete a floor and its shapes',
  'openapi.plans.draw_a_shape_on_a_floor': 'Draw a shape on a floor',
  'openapi.plans.each_pin_with_the_pinned_node':
    'Each pin with the pinned node’s name and path. Refused (415) unless the file is an image of kind `plan`.',
  'openapi.plans.edit_a_floor': 'Edit a floor',
  'openapi.plans.erase_a_shape': 'Erase a shape',
  'openapi.plans.every_property_across_every_client_with':
    'Every property across every client, with its client’s name, address, and point; an account limited to one client gets that client’s properties alone.',
  'openapi.plans.get_a_map_picture_around_a': 'Get a map picture around a property',
  'openapi.plans.get_a_map_picture_of_every': 'Get a map picture of every placed property',
  'openapi.plans.ground_up_in_the_property_s': 'Ground-up, in the property’s floor order.',
  'openapi.plans.in_draw_order': 'In draw order.',
  'openapi.plans.list_a_property_s_floors': 'List a property’s floors',
  'openapi.plans.list_every_property_for_the_map': 'List every property for the map',
  'openapi.plans.list_the_pins_on_a_floor': 'List the pins on a floor plan',
  'openapi.plans.list_the_shapes_drawn_on_a': 'List the shapes drawn on a floor',
  'openapi.plans.move_relabel_reorder_or_relink_a': 'Move, relabel, reorder, or relink a shape',
  'openapi.plans.nodetype_is_item_rack_or_drop':
    '`nodeType` is `item`, `rack`, or `drop`; `x` and `y` are fractions of the image (0–1). The node must lie under the node the plan hangs off (400 otherwise). Refused (415) unless the file is an image of kind `plan`.',
  'openapi.plans.place_or_move_a_pin_on': 'Place or move a pin on a floor plan',
  'openapi.plans.rename_re_level_or_reorder_it':
    'Rename, re-level, or reorder it, set its underlay, scale, or map alignment. An underlay must be a plan image in the same property (415 for a file that is not one).',
  'openapi.plans.reorder_a_property_s_floors': 'Reorder a property’s floors',
  'openapi.plans.take_a_pin_off_a_floor': 'Take a pin off a floor plan',
  'openapi.properties.a_changed_address_is_looked_up':
    'A changed address is looked up again for the map.',
  'openapi.properties.a_floorid_when_given_must_name':
    'A `floorId`, when given, must name one of the property’s own floors.',
  'openapi.properties.add_a_device_to_a_property': 'Add a device to a property’s inventory',
  'openapi.properties.admin_or_owner_only_moves_the':
    'Admin or owner only. Moves the property and its tree to the recycle bin.',
  'openapi.properties.also_says_whether_sealed_access_codes':
    'Also says whether sealed access codes are stored for the property, never the codes. Answers an `ETag` carrying the property’s `updatedAt`, for `If-Match` on a later write.',
  'openapi.properties.create_a_top_level_room_in': 'Create a top-level room in a property',
  'openapi.properties.delete_a_property_and_everything_in':
    'Delete a property and everything in it',
  'openapi.properties.edit_a_property': 'Edit a property',
  'openapi.properties.every_device_that_belongs_to_the':
    'Every device that belongs to the property, placed in a room or rack or not.',
  'openapi.properties.get_a_property_with_its_top': 'Get a property with its top-level rooms',
  'openapi.properties.list_a_property_s_inventory': 'List a property’s inventory',
  'openapi.properties.the_device_is_added_unplaced_to':
    'The device is added unplaced, to be assigned to a room or rack later. Its `details` must match its type.',
  'openapi.racks.a_copy_in_the_same_room':
    'A copy in the same room with copies of everything mounted in it, under fresh names; no photos or links.',
  'openapi.racks.add_a_device_to_a_rack': 'Add a device to a rack',
  'openapi.racks.add_a_gallery_device_set_to': 'Add a gallery device set to a rack',
  'openapi.racks.delete_a_rack_and_everything_in': 'Delete a rack and everything in it',
  'openapi.racks.duplicate_a_rack': 'Duplicate a rack',
  'openapi.racks.edit_a_rack': 'Edit a rack',
  'openapi.racks.edit_a_reservation': 'Edit a reservation',
  'openapi.racks.every_device_of_the_set_mounted':
    'Every device of the set, mounted from the top in order, each in the device’s history. Refused (409) when the rack’s height leaves fewer free units than the set takes.',
  'openapi.racks.get_a_rack_with_its_devices': 'Get a rack with its devices and reservations',
  'openapi.racks.its_range_label_or_owner_the':
    'Its range, label, or owner; the range must still start at or below the unit it ends on.',
  'openapi.racks.moves_the_rack_and_its_devices':
    'Moves the rack and its devices to the recycle bin.',
  'openapi.racks.rack_only_parts_are_allowed_here':
    'Rack-only parts are allowed here, and a device may sit in one of the rack’s shelves or drawers (`parentItemId`). A mounted device lands below what is already there; a rear or full-depth device is refused where the rack’s rear has no room, and one that would land on a reserved unit range is refused (409) unless `allowReserved=true`.',
  'openapi.racks.release_a_reservation': 'Release a reservation',
  'openapi.racks.reorder_a_rack_top_to_bottom': 'Reorder a rack, top to bottom',
  'openapi.racks.reserve_a_unit_range_for_planned': 'Reserve a unit range for planned gear',
  'openapi.racks.the_list_must_name_every_device':
    'The list must name every device in the rack exactly once. The rack’s `updatedAt` moves with the order.',
  'openapi.racks.the_rack_s_devices_in_order':
    'The rack’s devices in order, top to bottom, and its reserved unit ranges. Answers an `ETag` carrying the rack’s `updatedAt`, for `If-Match` on a later write.',
  'openapi.racks.the_range_must_start_at_or':
    'The range must start at or below the unit it ends on.',
  'openapi.reports.404_when_no_logo_is_set':
    '404 when no logo is set. Answers an `ETag`; a matching `If-None-Match` is answered 304 with no body.',
  'openapi.reports.admin_or_owner_only_an_account':
    'Admin or owner only; an account limited to one client gets that client alone. Every table in creation order with JSON columns decoded — never password hashes, sessions, tokens, device credentials, or photo bytes. Sent as a download named for the day.',
  'openapi.reports.an_admin_or_owner_not_limited':
    'An admin or owner not limited to one client only.',
  'openapi.reports.an_admin_or_owner_not_limited_2':
    'An admin or owner not limited to one client only. Replaces any logo already set.',
  'openapi.reports.an_admin_or_owner_not_limited_3':
    'An admin or owner not limited to one client only. 404 when no logo is set.',
  'openapi.reports.change_the_report_branding_and_section':
    'Change the report branding and section defaults',
  'openapi.reports.check_a_property_import_without_writing':
    'Check a property import without writing it',
  'openapi.reports.download_a_client_or_property_report':
    'Download a client or property report as a Word document',
  'openapi.reports.download_a_client_or_property_report_2':
    'Download a client or property report as a PDF',
  'openapi.reports.download_the_report_logo': 'Download the report logo',
  'openapi.reports.download_the_whole_map_as_json': 'Download the whole map as JSON',
  'openapi.reports.get_a_client_or_property_report': 'Get a client or property report as a page',
  'openapi.reports.get_the_report_branding_and_section':
    'Get the report branding and section defaults',
  'openapi.reports.import_devices_into_a_room': 'Import devices into a room',
  'openapi.reports.import_rooms_racks_cable_runs_or':
    'Import rooms, racks, cable runs, or links into a property',
  'openapi.reports.remove_the_report_logo': 'Remove the report logo',
  'openapi.reports.takes_the_same_body_as_post':
    'Takes the same body as POST /api/properties/:id/import and answers the same result — what would be made and what would be skipped, with each reason — with nothing written. Not counted against the hourly import allowance.',
  'openapi.reports.the_company_name_cover_and_footer':
    'The company name, cover and footer lines, the section defaults, and when the logo was last set.',
  'openapi.reports.upload_the_report_logo': 'Upload the report logo',
  'openapi.rooms.a_copy_beside_the_original_with':
    'A copy beside the original with its sub-rooms, racks, devices, and drops, under fresh names; no photos or links.',
  'openapi.rooms.add_a_device_to_a_room': 'Add a device to a room',
  'openapi.rooms.both_ends_must_be_in_the':
    'Both ends must be in the property, on free ports, and the link the run would stand for must be allowed. A typed cable ID already used in the property is refused (409); a blank one is generated.',
  'openapi.rooms.create_a_batch_of_cable_drops': 'Create a batch of cable runs from a pattern',
  'openapi.rooms.create_a_cable_drop_in_a': 'Create a cable run in a room',
  'openapi.rooms.create_a_rack_in_a_room': 'Create a rack in a room',
  'openapi.rooms.create_a_sub_room': 'Create a sub-room',
  'openapi.rooms.delete_a_room_and_everything_in': 'Delete a room and everything in it',
  'openapi.rooms.duplicate_a_room': 'Duplicate a room',
  'openapi.rooms.edit_a_room': 'Edit a room',
  'openapi.rooms.get_a_room_with_what_it': 'Get a room with what it holds',
  'openapi.rooms.its_details_must_match_its_type':
    'Its `details` must match its type. Rack-only parts are refused here: they go in a rack.',
  'openapi.rooms.moves_the_room_and_what_it':
    'Moves the room and what it holds to the recycle bin.',
  'openapi.rooms.the_pattern_carries_n_counted_from':
    "The pattern carries `'{'n'}'` (counted from `start`, padded) or `'{'port'}'` (the origin’s port, advancing one per run). Every run passes the same checks as a single drop before any is made: a label already in the room is refused (409), and a port in use or a pattern that repeats a label (400).",
  'openapi.rooms.the_room_with_its_sub_rooms':
    'The room with its sub-rooms, racks, devices, and cable runs. Answers an `ETag` carrying the room’s `updatedAt`, for `If-Match` on a later write.',
  'openapi.search_views.admin_or_owner_only_and_only':
    'Admin or owner only, and only an account not limited to one client. Every field defaults, so a partial body still saves a whole scheme. Affects IDs generated from now on; existing IDs keep theirs.',
  'openapi.search_views.change_its_name_scope_filters_or':
    "Change its name, scope, filters, or manual layout (`positions`, node id to `'{' x, y '}'`; `'{}'` is the automatic layout). Held to the same rules as saving.",
  'openapi.search_views.download_a_resources_table_as_an':
    'Download a Resources table as an Excel workbook',
  'openapi.search_views.download_a_resources_table_as_csv': 'Download a Resources table as CSV',
  'openapi.search_views.edit_a_saved_topology_view': 'Edit a saved topology view',
  'openapi.search_views.every_saved_view_of_the_client': 'Every saved view of the client, by name.',
  'openapi.search_views.get_one_page_of_a_resources': 'Get one page of a Resources table',
  'openapi.search_views.get_one_property_whole_for_keeping':
    'Get one property whole, for keeping it offline',
  'openapi.search_views.get_the_dashboard_s_figures': 'Get the dashboard’s figures',
  'openapi.search_views.get_the_naming_scheme': 'Get the naming scheme',
  'openapi.search_views.its_property_and_rooms_must_be':
    'Its property and rooms must be the client’s, and its name unique within the client in any case (400 otherwise). Views are not part of the map, so saving one leaves no history row.',
  'openapi.search_views.list_a_client_s_saved_topology': 'List a client’s saved topology views',
  'openapi.search_views.list_the_records_behind_needs_attention':
    'List the records behind “Needs attention”',
  'openapi.search_views.list_what_has_changed_since_a': 'List what has changed since a moment',
  'openapi.search_views.match_text_read_off_a_label': 'Match text read off a label',
  'openapi.search_views.remove_a_saved_topology_view': 'Remove a saved topology view',
  'openapi.search_views.replace_the_naming_scheme': 'Replace the naming scheme',
  'openapi.search_views.save_a_topology_view': 'Save a topology view',
  'openapi.search_views.search_everything': 'Search everything',
  'openapi.search_views.suggest_addresses': 'Suggest addresses',
  'openapi.search_views.the_account_s_short_id_scheme':
    'The account’s short-ID scheme: the separator, the number width, whether typed IDs must be uppercase, and the per-type prefix overrides.',
  'openapi.system.check_the_service_is_up': 'Check the service is up',
  'openapi.system.every_route_an_api_token_may':
    'Every route an API token may call, with the shared schemas its requests and replies are validated with. A client (portal) account is refused.',
  'openapi.system.get_this_api_reference_as_an':
    'Get this API reference as an OpenAPI 3.1 document',
  'openapi.system.needs_no_session_or_token_an':
    'Needs no session or token: an uptime monitor calls it. Says which release is running and whether the database answers, and nothing else.',
  'openapi.tags.a_client_s_sites_buildings_offices': 'A client’s sites: buildings, offices, homes.',
  'openapi.tags.cable_runs_their_test_readings_and':
    'Cable runs, their test readings, and the pathways they travel through.',
  'openapi.tags.checklist_templates_checklists_work_orders_sign':
    'Checklist templates, checklists, work orders, sign-offs, and service requests.',
  'openapi.tags.contacts_articles_records_and_service_entries':
    'Contacts, articles, records, and service entries.',
  'openapi.tags.every_piece_of_equipment_switches_panels':
    'Every piece of equipment: switches, panels, access points, endpoints.',
  'openapi.tags.floor_plans_the_shapes_drawn_on':
    'Floor plans, the shapes drawn on them, and the map of properties.',
  'openapi.tags.notes_tags_who_is_responsible_relationships':
    'Notes, tags, who is responsible, relationships, NFC tags, and history.',
  'openapi.tags.photos_and_attached_files_on_any': 'Photos and attached files on any record.',
  'openapi.tags.port_to_port_links_lag_and':
    'Port-to-port links, LAG and mirror groups, switch stacks, and power feeds.',
  'openapi.tags.racks_in_a_room_their_device':
    'Racks in a room, their device order, and reserved units.',
  'openapi.tags.reports_spreadsheets_the_full_export_and':
    'Reports, spreadsheets, the full export, and imports.',
  'openapi.tags.rooms_within_a_property_nested_as':
    'Rooms within a property, nested as deep as the building is.',
  'openapi.tags.search_the_resource_tables_the_overview':
    'Search, the resource tables, the overview, saved views, and offline sync.',
  'openapi.tags.stock_places_custom_device_types_and':
    'Stock places, custom device types, and device presets.',
  'openapi.tags.the_audit_log_webhooks_the_recycle':
    'The audit log, webhooks, the recycle bin, archiving, and moves.',
  'openapi.tags.the_companies_you_document_and_their':
    'The companies you document, and their whole tree.',
  'openapi.tags.the_read_only_mcp_server_a':
    'The read-only MCP server a customer points their own AI client at (Claude, Claude Code, Cursor).',
  'openapi.tags.vlans_ip_reservations_circuits_and_wireless':
    'VLANs, IP reservations, circuits, and wireless networks.',
  'openapi.tags.whether_the_service_is_up_and':
    'Whether the service is up, and this reference itself.',
  'openapi.tags.your_own_account_its_picture_and':
    'Your own account, its picture, and (for an admin) the other accounts.',
} as const;
