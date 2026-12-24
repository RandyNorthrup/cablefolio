# Places and devices

Everything you record hangs off a client: a client has properties, a property has rooms, and a room holds devices, racks, cable runs, and sub-rooms. This page covers adding, changing, moving, copying, archiving, and deleting them.

## Add a client or a property

1. On the home page, press **Add client** in the **All clients** heading, type the **Client name**, and press **Add client**.
2. Open the client and press **Add property** in the **Properties** heading.
3. Fill in the **Property name**, the **Type** (**Business** or **Residential**), and the address. Under **Access**, note **Parking**, **How to get in**, and **Hours**; gate, alarm, and lockbox codes go in the property's sealed **Access codes** section instead, with any other code under its notes.
4. Press **Add property**.

## Add a room

1. Open the property and press **Add room** in the **Rooms** heading.
2. Type the **Room name** and choose its **Type**: **Interior room**, or **External location** for a pole, pedestal, or outside wall.
3. If the property has drawn floors, pick the **Floor** the room is on, then press **Add room**.

A room inside a room is a sub-room: open the room and press **Add sub-room**.

## Add a rack

Open the room, press **Add rack** in the **Racks** heading, give it a **Rack name** and, if you know them, its **Type**, **Role**, **Height**, **U numbering**, **Depth**, and **Mount type**, and press **Add rack**.

## Add a device

1. Open the room (or rack) and press **Add device**.
2. To save typing, pick a saved model in **Start from preset**. It fills the type, make, model, height, and typed details.
3. Choose the **Type**. Leave **Name** blank to get the generated name shown under the field.
4. Fill in **Make**, **Model**, **Serial number**, **Firmware**, **IP address**, and **MAC address**; on a desktop the sheet sets the short fields two to a row. The camera button beside the serial and MAC fields reads them off the label; see [Labels and QR codes](/help/labels-and-qr-codes#read-a-serial-or-mac-with-the-camera).
5. Under **Lifecycle**, set the **Status** (**Planned**, **Installed**, **Spare**, or **Retired**) and any dates and order details.
6. Press **Add device**.

If the serial number, IP address, or MAC address you type is already on another device at the property, a note under the field names that device ("Already on …"). You can still save.

To fill a room from a scanner export or spreadsheet, press **Import devices** in the room's **Devices** heading (up to {{IMPORT_MAX_ROWS}} rows at a time). See [Importing and reviewing](/help/importing).<!--plans--> Every plan imports spreadsheets and scanner exports; importing from IT Glue, Hudu, or Passportal comes with the paid plans.<!--/plans-->

## Choose how short IDs are made

Every place and device gets a short ID, such as SW01. An owner or admin who sees every client sets how they are built: open **Settings**, then **Naming scheme**. **Start from preset** fills the form in from a ready scheme, the four TIA-606 classes among them. Change what you like and press **Save naming scheme**. IDs that already exist stay as they are.

## Record an internet circuit

On the client's page, open **Network** and press **Add circuit** in the **Circuits** heading. Record the **Provider**, its reference, the speeds, the hand-off, the support phone, the account number, the **Monthly cost**, and the contract dates. A contract that is about to end shows under **Needs attention**.

Above the list, the page adds up the monthly and yearly cost and the bandwidth, and says which contracts have ended or end soon. **Audit CSV** downloads the list for a bill review.

## Record VLANs and wireless networks

On the client's page, open **Network**. **Add VLAN** records a VLAN with its tag, name, subnet, gateway, DHCP range, and purpose, and **Add WLAN** records a wireless network and the VLAN it uses. A property's own **Network** part lists the VLANs that apply there. Press a VLAN to see the ports that carry it and the addresses reserved on it.

## Work with a rack

The rack page draws the rack as it hangs, each device labeled with the units it covers, counted from the bottom, or from the top if the rack's **U numbering** says so.

- Drag a device type or preset from the palette onto the rack, or press **Add a device here** in a free space.
- Type in the palette's **Find a type or preset** box to narrow it to the types and the presets that match. A preset is found by its name, make, or model. The palette shows two rows of presets and two of types; when there are more, the last cell says how many (such as **38 more**) and shows them all.
- Every range of units is written one way, such as **U33–32**: on the drawing, the device page, labels, reservations, the history, and the report.
- Drag a device by its grip to reorder it, or use the up and down buttons in the **Mounted devices** list, which is beside the drawing on a desktop and under it on a phone. **Undo** and **Redo** step through reorders. The box above the list finds a device by its name, a tag, or the person responsible.
- **Highlight VLAN**, above the drawing, marks the ports that carry the VLAN you choose. **None** takes the marks off.
- **Connections**, in the row of links under the rack's name, lists every link to and from its devices, with the port at each end and the cable.
- On a desktop, press a device's gear to open its settings beside the rack; **Copy**, **Paste**, and **Delete**, above the drawing, act on it.
- **Reserve units**, in the **Reserved units** heading, keeps space for planned gear. Placing a device there asks **Place on reserved units?**; **Place anyway** overrides it.

## Save a model as a preset

On a device's page press **More**, then **Save as preset**. Presets live in [Settings › Presets](/presets), where **Add preset** makes one from scratch, **Layout** draws the model's front and back faces, and **Import** and **Download** beside them move the library as a file. Whoever saved a preset, or a manager, may edit it (the pencil) or remove it (the trash can). Changing a preset never changes devices already made from it.

## Move, swap, or copy

- A device: press **Move device** and choose **Move to**. Links the new place cannot keep are listed before you confirm. On a desktop you can also drag it in the tree.
- A room or a property: press **More**, then **Move**, and pick another property or client.
- On a device's page, **More**, then **Move to stock**, records that a device is waiting in one of your stock places.
- **More**, then **Duplicate**, on a room, rack, or device page makes a copy.

## Swap a failed device

Use this when the hardware is replaced and everything around it stays.

1. On the device's page, press **More**, then **Swap device**. The sheet lists what stays: the name, the place, the IP address, the port labels, the links, and any power feeds.
2. Under **New box label**, press **Scan box label** and point the camera at the sticker on the new box, or press **Paste label text** and paste what it says.
3. Check the make, model, serial, and MAC it found, and press **Apply to form**. Type anything it missed.
4. Press **Swap device**.

The sheet then shows the old hardware, the new hardware, and the date. Links on ports the new device does not have are removed, and so are power feeds on outlets it does not have; the sheet says how many. Press **Print label** there for a new QR label, or download a file for your labeler.

## See every device at a property

Open the property, then **Devices**. **List** shows them in one list, and **By room** groups them by the room they are in. Devices that are not in a room yet come first; press **Assign** on one to choose its room.

## Archive a client or property

An owner or admin can press **More**, then **Archive client** or **Archive property**. It leaves the lists, the Needs attention counts, and Resources, and is read-only until unarchived; search, the export, and its reports still have it. **Show archived** brings archived records back into a list; **Unarchive client** or **Unarchive property**, at the top of its page, reverses it.

## Undo an edit

Open **History** on the record. Each change shows what the fields were and what they became, with who made it and when. Press **Revert** on an edit to put its fields back. The revert is recorded as a change of its own.

## Delete and restore

On a page, press **More**, then **Delete**, and confirm. What you delete, with everything under it, goes to the [Recycle bin](/recycle-bin) for {{RECYCLE_BIN_RETENTION_DAYS}} days<!--plans-->, or longer on a plan that keeps deletions longer<!--/plans-->. The confirmation and the recycle bin say how long. Open **Settings**, then **Recycle bin**, and press **Restore** to put it back where it was, with its photos, files, notes, tags, and links. An owner or admin can press **Remove for good** instead.

A restore leaves out what no longer has a place, such as a link to a device that is gone, and says how many. If the room or property it was in has moved since, move that back first; the message says where. Share links and guest passes do not come back: make new ones. Something elsewhere that pointed at it, such as a saved view of that property, has to be pointed at it again.

> A user account can add and edit anything but cannot delete a client or a property. See [Accounts and security](/help/accounts-and-security#who-can-do-what).
