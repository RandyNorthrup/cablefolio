# Ports and links

A link records what a device connects to — over a cable run, a patch cord, fiber, a mesh hop, or a VPN — and the ports screen draws each device's faceplate so you can see, make, and trace those connections.

## See a device's ports

A switch, patch panel, or any device with numbered ports shows a **Ports** section in the **Connections** part of its page: the faceplate, how many ports are in use, and **Manage ports**.

- Tap a port to see its label, VLAN, PoE, and what it is connected to, with a button to open the device at the other end.
- Each port is colored by its state: **Complete**, **Incomplete**, **Run landed**, or **Free**. The ports screen has a key.
- On a desktop, resting the pointer on a port shows the same facts, in a card on the ports screen. On a rack's drawing, it also lights every port the connection passes through.

## Link a device to another

1. On the device's page, open **Connections** and press **Add link** in the **Links** heading.
2. In **Link to**, choose the device; each choice names the kind of link. Only devices the link rules allow are offered.
3. For a wired link, choose the **Cable run** it travels over, if any, and the **Port on** each device. Only free ports are offered.
4. Add a **Label**, a **Status** (**Planned**, **Connected**, or **Decommissioning**), and **Notes** if useful.
5. Press **Link**.

A link over a cable run takes its cable and length from the run; a direct patch cord records its own.

## Link from the ports screen

Press **Manage ports**. The page opens on the faceplate and a list of the ports in use, each with what it is connected to; while none is in use, the list shows every port. **All**, **Free**, and **In use** change what the list shows.

Tap a free port on the faceplate: **Link port …** opens with that port chosen. You can also drag a port onto a port of a device in **Devices in reach** to patch the two directly; a link the rules refuse says why. With a mouse, right-click a port (or focus it and press `Shift+F10`) for **Connect…**, **Edit link…**, and **Disconnect**. While the ports are being edited, **Devices in reach** is hidden.

## Find a device's switch port

1. Open the device, then **Connections**. The **Links** list names the device at the other end of each link.
2. Press **Trace** on a link. The **Cable trace** sheet walks the path hop by hop — each device port, each patch panel port and its side, and the run traveled — to the far end. Every device in it opens its page.

On the ports screen, tapping a port that is in use opens **Trace port …**.

## Edit or remove a link

- The pencil at the end of a link's row opens **Edit link**: change the label, status, and notes — and, for a direct patch cord, its cable and test result — then press **Save link**.
- The trash can removes one link after a confirm. **Clear all**, shown when the device has more than one, removes every link on it.

## Edit ports in bulk

1. On the ports screen press **Edit ports** at the top of the page. A table of every port opens. Above it, **All**, **Free**, and **In use** narrow it, and the filter box searches by label, VLAN, or device.
2. Change a port's label, VLAN, connector, speed, duplex, PoE mode, or enabled flag in its row.
3. For a range, open **Edit a range of ports**, Shift-click two ports on the faceplate (or set **First port** and **Last port**), check **Set label**, **Set VLAN**, **Set speed**, **Set duplex**, or **Set PoE mode**, and press **Apply to ports …**.
4. Press **Save ports**, or **Discard changes**. **Done editing** closes the table. Edits you have not saved are kept, and a line above the list says so, with the same two buttons.

The VLAN box offers the property's VLAN table, but a tag the table does not hold is still saved.

## Fill ports in from a switch's own table

If you have a copy of what the switch says about its ports, you can paste it in instead of typing it. {{APP_NAME}} reads only the text you paste; it never connects to the switch.

1. On the switch's ports screen, press **Paste table** at the top of the page.
2. Paste the output of one command: the LLDP or CDP neighbors, the MAC address table, or the interface status. **Table format** is worked out from the text; choose it yourself if the guess is wrong.
3. Look through **Proposed links** and **Port updates**. Uncheck anything that is wrong. A link that is already recorded is skipped.
4. Press **Apply selected**. Nothing is saved before this.

## Patch panels

A patch panel port has two sides: the **A side** faces the devices and the uplink, and the **B side** is where a cable run lands, one run per port. A modular panel's cassettes are edited on its ports screen: press **Edit ports**, change them, and press **Save cassettes**. The **Connections** part of the panel's page also shows a **Patch schedule** — each position's state, rear run, front patch, cable, and test — narrowed with **All**, **Tested**, or **Untested**.

## Group ports, stack switches, and hang devices off a port

These are in the **Connections** part of the device's page.

- **Link groups** records link aggregation and port mirrors: press **Add group**.
- **Stack**, on a switch, records the switches that act as one: press **Make a stack**, add the members in order, and choose the **Master**.
- **Hangs off a port** records a device plugged into another device's port, such as a phone off a switch port: press **Hang off a port**. The trace and the topology map follow it.

## Record what powers a device

On the device's page, open **Connections**. **Power** says what the device is fed by.

1. Press **Connect power**.
2. Choose the **Power source** (a UPS, a PDU, or a power strip at the same property with an outlet free) and the **Outlet**.
3. Press **Connect**.

On the page of the UPS, PDU, or strip, **Power** lists its outlets and what each one feeds. Press **Connect** on a free outlet to choose the device from that side. **Disconnect** frees the outlet.

## Record Dante audio routes

On a property's page, open **Network**. **Dante audio routing** lists which transmitter channel feeds which receiver channel.

- **Add route** records one: the **TX device** and **TX channel**, the **RX device** and **RX channel**, and, if you know them, the sample rate, encoding, and multicast flow.
- **Import XML / CSV** reads a preset saved from Dante Controller, or a CSV. Check the preview, check the box to replace the routes already listed if that is what you want, and press **Import … routes**.
- **CSV** downloads the list.

These are the routes as recorded. {{APP_NAME}} does not read them from the audio network.

Related: [Cable runs and testing](/help/cable-runs-and-testing) and [Topology](/help/topology).
