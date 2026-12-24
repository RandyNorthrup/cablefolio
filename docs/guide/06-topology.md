# Topology

The topology map draws a client's network from the internet down — every device beneath what it links to, with the runs between them — and can be narrowed, rearranged, saved as a named view, and downloaded.

## Open the map

Press **Topology map** on a client's page to draw the whole client, or on a property's page to start with that property. When the client has more than one property, the **Show** list above the map switches between **Every property** and one at a time.

## Read the map

- Each device is a box under the device it connects up to. Links are drawn in the color of what they are made of, unless the link or its run has a color of its own, and the key under the map names every color in use.
- Rest the pointer on a device, or focus it, to see its facts in a card.
- Tap a device to open its details: beside the map on a desktop, or in a sheet on a phone. **Open device** in the details goes to the device's page.
- The line under the map counts the devices and links drawn, and says how many were left out by filters or lead outside the rooms shown.
- **Fit**, near the end of the row of tools above the map, sizes the whole map to the frame. **Actual size** draws it full size and lets the frame scroll, for reading the small print.
- The devices of each room are boxed together, and the room's name sits at the box's head, or at its foot when lines cross the head.
- Two devices joined by more than one link are drawn with one line, its words ending **+ 1 more** (or however many run beside it).

## Choose a view

**View** switches how the same devices are drawn:

- **Topology**: the network as it is cabled, each link in the color of its medium.
- **Wiring**: each run colored by its cable type — a wiring map.
- **Signal flow**: each link drawn by the signal it carries (video, audio, control, network), as an AV diagram reads.
- **Layer 3**: the subnets as lanes, each device in the one its address falls in.

## Narrow the map

- **Rooms**: draw only the devices in the rooms you check.
- **Links**: draw only the kinds of link you check.
- **Runs**: draw only active or spare runs.

Leave a filter empty to draw everything of its kind. Each filter in use shows as a chip with its own remove button, and **Clear all** removes them all.

**Pass through patch panels**, under **Layout**, hides the panels and draws each run behind them as one link, with the lengths added up.

## Rearrange the map

Drag a device to move it where it reads best (every view but **Layer 3**, which places devices by subnet). **Reset layout**, under **Layout**, puts every device back where the automatic layout drew it. To keep your arrangement, save it as a view.

## Save a view

1. Set up the scope, filters, and layout you want.
2. Press **Saved views**, type a name in **Name this view**, and press **Save**.
3. Later, press **Saved views** and choose it to draw the map that way again. The view has its own address, so you can bookmark it.

With a saved view chosen, the button shows its name; press it, then **Update …**, to save your changes to it, or **Leave this view** to go back to the map without it. The trash can beside a view removes it, after asking.

## Download the map

Press **Download** above the map and choose:

- **PNG picture**: a picture to share.
- **SVG drawing**: a drawing you can edit.
- **draw.io diagram**: a file to open and rework in draw.io.
- **Mermaid text**: the map as Mermaid text, to paste into a document or a wiki that draws Mermaid diagrams.

The topology map is also drawn inside the client and property reports. See [Reports and sharing](/help/reports-and-sharing).

## On a phone

At **Actual size**, a map wider than the screen scrolls sideways. A tapped device's details open in a sheet.

Related: [Ports and links](/help/ports-and-links) for what the lines are made from.
