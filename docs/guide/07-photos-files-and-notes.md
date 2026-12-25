# Photos, files, and notes

Every client, property, room, rack, device, and cable run can carry photos, files, and a running log of notes; this page covers adding them, marking photos up, finding them again, and archiving what is out of date.

Photos and files are in the **Photos & files** part of a page, or in **Documents** on a client or a property. **Notes** goes with the overview: beside it on a wide screen, under it on a narrower one.

## Take or add photos

1. On the page, open **Photos & files** (**Documents** on a client or a property) and press **Add photo** in the **Photos** heading. A phone offers its camera or its library; you can pick several at once.
2. For each photo, add a **Caption** and **Tags** if they help — up to {{PHOTO_TAGS_MAX}} tags of {{PHOTO_TAG_MAX_LENGTH}} characters, typed or picked from the suggestions. **Annotate** draws on it before it goes up.
3. Press **Upload photo** (or **Upload … photos**).

Photos are resized on your device first, so they go up quickly on mobile data, and keep the date the camera recorded. The app may ask once per session for your location; if you allow it, the photo records where it was taken.

## Look at a photo

Tap a thumbnail. The **Photo** sheet shows it full size with its size, when and where it was taken, and its tags.

- Change the **Caption** and press **Save caption**.
- A plan pin's **Photo** button files a picture straight onto the device you are standing in front of. See [Floor plans](/help/floor-plans#pin-devices-on-a-room-s-plan-picture).

## Mark up a photo

1. Open the photo and press **Annotate…** (or **Annotate** while uploading).
2. Choose **Arrow**, **Box**, or **Text** (type the words in **Text to place** first), and draw on the photo.
3. Or press **Place mark** to put the mark in the middle of the photo, then move it and change its size with the arrow buttons.
4. **Undo** takes off the last mark; **Clear** takes off every mark.
5. Press **Done**.

The marks are burned into the picture. Marking up a photo that is already filed saves a new copy and archives the original with the reason "{{PHOTO_ANNOTATED_REASON}}", so the picture as it came off the camera is never lost.

## Archive or restore a photo

1. Open the photo and press **Archive…**.
2. Type a **Reason** and press **Archive photo**. Your name and the time are kept with it.

**Show archived photos**, with their number, lists a gallery's archived photos. Open one and press **Restore** to bring it back. An owner or admin can press **Delete permanently**. In a client's **Documents**, **Archived photos from every property** lists those of everything under it.

## See a property's photos in order

On a property's page press **More**, then **Photo timeline**. The same link is in the **Photos** heading of its **Documents**. The newest 500 photos under the property are listed in the order they were taken, grouped by day; when there are more, the page says how many older ones it leaves out.

- Narrow it with **Room** and **Tag**.
- Press **Compare** on two photos to see them side by side under **Before and after**; the earlier one is always the before.
- **Where these were taken** draws the first nine photos that carry a location as numbered pins on a map, with a legend naming each. It is there when the property's address has a place on the map, and the filters above do not change it.

## Add a file

1. In **Photos & files** (or **Documents**), press **Add file** in the **Files** heading and choose the file.
2. Choose its **Kind** (**Manual**, **Config**, **Test result**, **Plan**, **Invoice**, **Video memo**, **Audio memo**, or **Other**) and give it a **Title**.
3. Press **Upload file**.

A file can be a PDF, an image, text, CSV, JSON, or a log; a tester or config export (.flw, .cfg, .conf); or a short video or audio memo, which plays where it is listed.
The pencil at the end of a file's row opens the **File** sheet, where you change its **Kind** or **Title**, or press **Archive…**. **Show archived files**, with their number, lists the archived ones; press **Open** on one to restore it. On a property, **Download all** in the **Files** heading saves every photo and file of the property, its rooms, racks, devices, and runs, as one ZIP.

On a device, every config file is also listed under **Config history** in **Photos & files**, where any two can be compared line by line.

## Write an article

Articles are the longer documents: a site summary, a reboot order, a runbook. They are in **Documents** on a client or a property.

1. Press **New article** in the **Articles** heading. Its form opens.
2. Type the **Title** and, if you sort articles into folders, a **Folder**. **Start from a template** fills an empty article with headings to follow, and **Import from file** fills it from a file you have.
3. Write the text. **Preview** shows it as it will read.
4. To keep it from the rest of the team until it is ready, check **Draft: only you and the managers can see it**.
5. Press **Save**.

An article opens to read. **Edit article** opens the form again, and **PDF** downloads it. Under **Review**, press **Mark reviewed** when you have read it through and it is still right. An article past its review date shows under **Needs attention**.

## Track what expires

**Records**, in **Documents** on a client or a property, lists certificates, domains, licenses, contracts, and warranties with the day each expires. Press **Add record** to add one. What expires within {{ATTENTION_RECORD_DAYS}} days shows under **Needs attention**.

## Write a note

1. Press **Write a note** in the **Notes** heading.
2. Type in **New note**.
3. Choose a **Level**: **Info**, **Warning**, or **Danger**.
4. Check **Pin as a flag on this page and every page below it** for something nobody should miss, such as "PoE budget is maxed — do not add cameras".
5. If the work has a ticket in another system, fill in the **Ticket reference** and, if you like, the **Ticket URL**. The note then shows the ticket, linked to its address.
6. Press **Add note**, or `Ctrl+Enter`.

A note's words are never edited; a correction is another note. Newest notes come first, each with who wrote it and when. Its author, or an owner or admin, can remove it with the trash can.

## Pin or unpin a flag

Press the flag button on a note, change its **Level** or the pin box, and press **Save flag**. A pinned note is shown as a banner at the top of its page and every page below it — on the property, its rooms, racks, devices, and runs — until somebody unpins it. **Hide** tucks a banner away for now without unpinning it, and **Show it** beside the hidden count brings it back.

> Pinned danger flags are counted under **Needs attention** on the home page.
