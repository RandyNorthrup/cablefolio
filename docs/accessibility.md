# Accessibility statement

{{APP_NAME}} is meant to be usable by everyone who works with it: on a phone on site, on a desktop in the office, with a keyboard, a screen reader, a larger text size, or a preference for less motion. This page says what it aims for, how that is checked, where it still falls short, and how to tell the team about a barrier.

## The target

The target is the Web Content Accessibility Guidelines (WCAG) 2.2 at level AA, for the whole app: the staff pages, the client portal, shared reports, one-time links, and guest links. A target is not a claim that every page meets it today; see **Known gaps** below. It includes:

- every task possible from a keyboard, with focus always visible and never trapped except inside an open dialog, which Escape closes;
- pages built from headings, landmarks, and labeled controls, with a "Skip to content" link first in the app and the portal;
- text contrast of at least 4.5 to 1, and 3 to 1 for the edges of controls, in both the light and the dark theme;
- main buttons and fields at least 44 pixels high on a touch screen;
- layouts that reflow from a phone's width to a wide monitor, and to 200% zoom, without scrolling sideways;
- movement kept to a minimum when the device asks for reduced motion.

## How it is checked

The project checks itself. No outside firm has tested the app for accessibility.

- **On every change to the code, in a real browser.** Test journeys drive the app as a Pixel 7, an iPhone 14, and a desktop Chrome window, and run the axe-core checker on the pages they pass through. Any violation stops the change. Five journeys run without it: offline sync, the basic start-up check, dragging in the tree, the check that pages hold still while they load, and the check of very long names. These runs use the light theme, and axe-core's own standard set of rules plus its rule for the size of buttons and links.
- **Once, more widely.** On December 24, 2026, axe-core was run with its WCAG 2.0, 2.1, and 2.2 rules for levels A and AA on 72 signed-in pages, in both themes, at phone (393 px), laptop (1440 px), and very wide (3440 px) sizes, and on 11 signed-out and 3 client-portal pages at the first two sizes. It found no violations. The signed-in pages were also laid out at 320 pixels wide, which is what 400% zoom on a desktop comes to, and at 640 pixels, which is 200% zoom of a 1280-pixel window; and with the line, letter, word, and paragraph spacing WCAG asks a page to bear. No page scrolls sideways. What the wider spacing still cuts short is under **Known gaps**.
- **Lighthouse.** Every change to the code also runs Lighthouse on the sign-in page, and its accessibility score must be at least 95 out of 100.
- **Keyboard paths built in.** The command palette (`Ctrl+K` or `Cmd+K`) reaches any page or record, `?` lists every shortcut, the client tree follows the WAI-ARIA tree pattern with the arrow keys, and dialogs keep focus inside until they close. Most dragging has a keyboard and single-pointer alternative; the exceptions are under **Known gaps**:
  - **Topology map:** focus a device node and use the arrow keys (hold `Shift` for larger steps), or open the device and use **Move device** and **Reset**.
  - **Floor plans:** choose a drawing tool and use **Place at center** to add rooms, walls, markers, notes, lines, arrows, or revision clouds, then select a shape and use **Move shape** in the inspector.
  - **Photo markup:** choose Arrow, Box, or Text (with words typed first), use **Place mark** to add it without dragging, and use **Move last mark** to position it.
  - **Client tree:** use **Move device** on the device's page instead of dragging, which runs the same check of what the move would break.
- **Reduced motion.** When the device asks for reduced motion, the app's transitions and animations are cut to an instant.
- **Conformance report.** The [conformance report](https://github.com/RandyNorthrup/cablefolio/blob/main/docs/accessibility-conformance-report.md) goes through WCAG 2.2 levels A and AA one criterion at a time. It is the project's own evaluation.

## Known gaps

These are the places the app does not yet fully meet the target, with the way around each where there is one.

- **Reshaping individual floor-plan corners from a keyboard.** Rooms, walls, lines, arrows, and clouds can be placed at the floor's center with **Place at center** and moved as a whole with **Move shape**, but dragging a single corner vertex or drawing an arbitrary freehand path still takes a pointer or a finger.
- **Measuring floor-plan scale and map alignment.** Setting the two-point scale span and picking two map-alignment anchor points on the floor drawing still use pointer taps on the canvas.
- **Resizing photo marks from a keyboard.** Arrows, boxes, and text can be placed with **Place mark** and moved with **Move last mark**, but changing an arrow's angle or a box's dimensions still uses dragging. A photo can also be filed without marks and described in its caption instead.
- **Drawings in the report.** The report is built from headings, lists, and tables, but its rack and floor-plan drawings are each one named picture ("Rack elevation: Rack A") rather than something a screen reader can step through.
- **Small buttons on a touch screen.** Some buttons inside lists and toolbars are 40 pixels high on a phone, and a few are 32, short of the 44 this app aims for.
- **Screen readers.** Nobody has yet worked through the whole app with NVDA, VoiceOver, or TalkBack. Automated checks find only part of what goes wrong in a screen reader.
- **Long text in tables and drawings.** The **Resources** tables cut a long cell short, more often when a browser is set to wider letter spacing, and the rack and port drawings cut long device names. The record each row opens, and the lists beside the drawings, give the text in full.

The customer sign-off is not a gap: where drawing a signature is not possible, the signer's typed name is the signature.

## Report a barrier

If something in {{APP_NAME}} is hard or impossible to use with the way you work, tell the team that gave you access: through a service request in the portal if you have a portal account, or however you normally reach them. If you run {{APP_NAME}} yourself, [open an issue](https://github.com/RandyNorthrup/cablefolio/issues). Say which page you were on, what you were trying to do, and what you use (browser, device, and any assistive technology). A barrier is treated as a defect, like any other.
