# Templates and the sample client

Start from something instead of a blank page: a sample client to look around in, a guided path to your first documented site, and a gallery of ready-made properties, device sets, checklists, and work orders.
<!--plans-->

All of it is on every plan. Only keeping a gallery checklist as one of your own templates needs a plan with checklist templates.
<!--/plans-->

## Document your first site

On a new {{APP_NAME}}, the **Clients** page shows **Document your first site**: five steps, each checked as soon as it is done, with the next one's button beside it. It takes about ten minutes from an empty account to a report you can send.

1. **Add a client**: press **Add your first client** and type the client's name.
2. **Make its first property from a template**: press **Choose a template**, pick **Small office**, **Retail store**, or **Home**, name the property, and press **Create property**. The property opens with its rooms, a rack holding the standard devices, the VLAN table, and a checklist.
3. **Fill in its devices**: open each device on the rack and record its make, model, serial, and address as you find them on site.
4. **Record its cable runs**: on each room, add the runs from the patch panel to the wall jacks, with the test result.
5. **Share it with the client**: on the property, open **Reports**, and make a share link under **Share**. The client reads the property's report with no account.

Press **Hide** to put the steps away on this device. They leave by themselves once every one is done. While you have the sample client, the card keeps its line with **Open it** and **Remove the sample**.

## Look around in the sample client

An owner or admin can add a sample client — a dental practice with a clinic, its rooms, networks, rack, devices, runs, records, and a runbook — to see {{APP_NAME}} full of the kind of documentation it holds. Some of it is due on purpose, so the dashboard and **Needs attention** have something to show.

1. On the **Clients** page, or in **Settings** › **Template gallery**, press **Add a sample client**. It opens when it is ready; its name ends in “(sample)”.
2. Change anything you like.
3. Press **Remove the sample** on the **Clients** page or the gallery. The client and everything under it go to the recycle bin, where they wait {{RECYCLE_BIN_RETENTION_DAYS}} days like anything else you delete.

## Make a property from a template

1. Open a client and, under **Properties**, press **New from template**.
2. Pick the template. The line under it says exactly what it makes.
3. Type the **Property name** and press **Create property**.

The property opens. Its devices are named and sized but have no make, model, address, or serial, and its VLANs have no subnet: those are what you record on site. Its checklist is copied into your checklist templates the first time a template uses it.<!--plans--> On a plan without checklist templates the property still gets its checklist, and nothing is added to your templates.<!--/plans-->

## Add a device set to a rack

1. Open the rack and, under **Rack contents**, press **Add a device set**.
2. Pick the set. The form lists its devices and says how many units it takes and how many the rack has free.
3. Press **Add the set**. A set that does not fit is refused with the room it needs.

## Plan a job from a work-order template

1. On a property, open **Work** and, under **Work orders**, press **New from template**.
2. Pick the template and the **Room** its rack goes in.
3. Press **Plan the work order**. The rack goes in the room with the template's devices planned in it, its checklist is made, and the work order that lists them all opens. **Complete** installs the devices and checks the tasks off. Like any other order, it first asks about records nobody has edited or verified; see [Complete a work order](/help/checklists-and-work-orders#complete-a-work-order).

## Copy a checklist template from the gallery

1. Open **Settings**, then **Template gallery**.
2. Under **Checklist templates**, press **Add to your checklist templates** on the one you want. It becomes one of your own templates, to rename and edit under **Checklist templates**.

<!--plans-->Copying one is writing a checklist template, which comes with Pro and Business. On a plan without it the button is grayed out and a note says which plan has it.<!--/plans-->
