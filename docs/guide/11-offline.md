# Offline

{{APP_NAME}} keeps working in a mechanical room, a basement, or an elevator: keep a property on your phone before you go, and the changes you make with no signal wait in a queue and are sent, in order, when the signal returns. Some changes need a connection; [they are listed below](#what-needs-a-connection).

## Keep a property on this device

1. With a signal, open the property and press **Keep offline**. On a client's page the same button keeps every property in the client's list.
2. Wait for the "Kept offline" message. The whole property is copied, with each photo's thumbnail and each file.
3. The button now reads **Kept offline** with the date, and **Refresh** and **Forget** beside it.

Press **Refresh** before a visit to bring the copy up to date, and **Forget** when you no longer need it. Most other pages you opened while you had a signal can also be read again without one, but not search, **Resources**, **Stock**, or the lists that [need a connection](#what-needs-a-connection).

A file too large to keep is named in the list rather than silently missing.

## See what this device holds

Open **Settings**, then **Offline**. **Kept properties** lists each one with when it was kept and its size, and **Refresh** and **Forget** for each.

## Work with no signal

When the connection drops, a banner says "You’re offline. Changes are saved here and sent when you’re back."

Edit as usual. Each change shows on the page straight away and the message says "Saved offline; will sync". These changes work with no signal:

- Places and devices: add, edit, and delete clients, properties, rooms, racks, and devices, a device's ports included.
- Cable runs: add one, add a batch from a pattern, edit, and delete.
- Contacts, VLANs, wireless networks, circuits, reserved IP addresses, records, and service history: add, edit, and delete.
- Notes: add, delete, and change a flag. Photos and files: add new ones.
- Checklists: check a step, mark it N/A, answer it, attach its photo, add a step, and rename the checklist. Work orders: edit the details.
- An audit walk: start, mark things seen, and finish.

Good to know:

- A photo taken with no signal shows its own picture at once, from the copy waiting to upload.
- Something you create offline shows **ID pending sync** in place of its short ID until it reaches the server.
- The label reader in **Scan a code** matches against the properties kept on the phone. See [Labels and QR codes](/help/labels-and-qr-codes#read-a-label-s-printed-text).

## What needs a connection

These need the server. A form or a button says "Could not reach the server" rather than pretend to have worked; a report, a download, or a picture does not open:

- Signing in, your profile, security, second factor, and API tokens.
- Accounts, invitations, the organization's settings, webhooks, share links, guest passes, snapshots, and backups.
- Revealing a device's credentials or a property's access codes.
- Links, power feeds, cable pathways, switch stacks, and tester readings.
- Moving a device, reordering a rack, duplicating, reserving rack units, and saving a preset.
- Tags and the responsible person.
- Drawing on a property's floor plan, and writing articles.
- Stock places, checklist templates, and Dante audio routes.
- Adding a checklist or a work order, a work order's tasks, completing a work order, and signing off.
- Importing from a file.
- Reports, PDFs, Word documents, CSV and Excel downloads, and the map pictures.
- Search across the server, and the **Resources** tables.

## Watch the queue

While changes are waiting, a line at the top of the screen says how many ("3 changes waiting to sync"). Press it to open **Settings › Offline**, where **Waiting to sync** lists each change and what it is doing:

- **Waiting to send**, or **Waiting to try again** when the server was busy or failed.
- **Refused**, with the server's own reason, when it broke a rule (a duplicate VLAN tag, for example).

The queue sends itself, oldest first, as soon as the browser is back online. While anything waits, the app also keeps trying by itself, soon at first and then every few minutes, so a weak signal that drops one save does not leave it behind. A change that depends on another waits for it, so a device added to a new room never arrives before its room. **Sync now** sends what is ready straight away. On a row, **Try again** retries it and **Discard** drops it.

## Settle a conflict

If someone else changed the same record while your change waited, the change is held, not applied. A banner says how many conflict ("1 change conflict"); press it to open **Settings › Offline**.

1. Compare **What you changed** with **What the server has**.
2. Press **Keep mine** to send your change on top of theirs, or **Take theirs** to drop your change.

Nothing is decided for you: an edit made on site and the one that overtook it are both somebody's considered choice.

> Signing out removes everything this device kept, including changes still waiting to sync. Send or settle them first.

Related: [Getting around](/help/getting-around) and [Accounts and security](/help/accounts-and-security).
