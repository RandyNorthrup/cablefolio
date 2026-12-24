# Search and shortcuts

Find any record from the header search, jump anywhere with the command palette, browse every record of a kind in the Resources tables, and use the keyboard shortcuts on a desktop.

## Search everything

1. Type in **Search…** in the header and press `Enter`. On a phone, press the **Search** button first to open the box. With a keyboard, `/` puts the cursor there from anywhere outside a field.
2. The **Search** page lists what matched, grouped under **Clients**, **Properties**, **Rooms**, **Racks**, **Devices**, and **Cable runs**, each result saying what matched and where it sits.
3. Press a result to open it. It opens at the part of the record that shows what matched.

Search looks through names, addresses, serial numbers, IP and MAC addresses, port labels, run labels, details, tags, contacts, notes, articles, records, file names, checklist steps, work orders and ticket references, VLANs, wireless networks, internet circuits (provider, reference, account number), and Dante audio routes. Type at least {{SEARCH_QUERY_MIN_LENGTH}} characters. Each device found wears its own type's icon (a switch, an access point, a camera), here and in the command palette. A result inside an archived client or property is marked **Archived**. If there are too many results, the page says so: add a word to narrow it.

On the search page you can change the words in the box and press **Search** again. The address of a results page can be bookmarked or shared with a colleague.

## Jump with the command palette

Press `Ctrl+K` (`⌘K` on a Mac) to open **Go to**, a box in the middle of the screen (the full width on a phone).

- Before you type, it lists your starred places and recently viewed places first, then quick links to the main pages — **Clients**, **Resources**, **Racks**, **Stock**, **Property map**, **Needs attention**, **Search page**, **Settings**, **What’s new** — and actions such as **Switch theme to …**, **Open the user guide**, and **Clear recently viewed**.
- Type to narrow the list. The sections of **Settings** your account has are found too, by name or by what they hold: "password" finds the page where you change yours. Once you have typed enough to search, the pages and actions whose names hold what you typed stay first (so "guide" still offers **Open the user guide**), then live results from the whole map, ending with **See all results for “…”**, which opens the search page.
- Move with the up and down arrow keys, press `Enter` to open the selected entry, and `Esc` to close. `Ctrl+K` again also closes it.

## Browse every record in a table

Press **Resources** in the header (behind the **Views** button on a phone). It has a row of links, one per record type, across every client: **Clients**, **Properties**, **Rooms**, **Racks**, **Devices**, **Ports**, **Cable runs**, **Links**, **Contacts**, **VLANs**, **WLANs**, **Checklists**, and **Files**.

- **Scope** narrows the table to one client or property; **Columns** chooses what is shown. Press a column heading to sort by it.
- Press **Saved views**, type a name in **Name this view**, and press **Save** to keep the current table setup; choose it later from the same list.
- **Export**, then **CSV** or **Excel**, downloads every row that matches the scope and filters, in the table's order and with the columns shown — not only the page you are on, up to {{RESOURCE_EXPORT_MAX}} rows.
- In **Devices**, **Cable runs**, and **Links**, check rows and press **Set…** to change them together: the status and, for devices, a tag, the responsible person, and the room. One edit takes up to {{BULK_EDIT_MAX_ROWS}} rows.

## Keyboard shortcuts

Press `?` outside a text field, or **Keyboard shortcuts** under **Help** in Settings, to see this list in the app.

- `Ctrl+K` / `⌘K` — open or close the command palette
- `/` — jump to the search box
- `Ctrl+B` / `⌘B` — show or hide the sidebar (the tree, or the Settings sections)
- `Ctrl+H` / `⌘H` — show or hide the side panels on the floor plan and ports pages
- `Ctrl+Z` / `⌘Z` — undo a reorder in the rack editor
- `Ctrl+Shift+Z` / `⌘⇧Z` — redo a reorder in the rack editor
- `Ctrl+D` / `⌘D` — duplicate the rack (rack editor)
- `Ctrl+C` / `⌘C` — copy the selected device (rack editor)
- `Ctrl+V` / `⌘V` — paste a copy of the device (rack editor)
- `Delete` — delete the selected device (rack editor)
- `?` — show the list of shortcuts
- `Esc` — close a panel, a dialog, or the list

A few more work where you are:

- `Ctrl+Enter` / `⌘Enter` in a new note adds it.
- In the tree, the arrow keys, `Home`, and `End` move between rows, `Enter` opens one, and `Shift+F10` or the menu key opens its actions.
- On the ports screen, `Shift+F10` or the menu key on a focused port opens its menu.

`Ctrl+H` works where **Hide panels** is shown, on a desktop-width screen; copy, paste, and delete in the rack editor need a device selected, which is also a desktop feature. `/`, `?`, and the rack keys do nothing while you are typing in a field.

Related: [Getting around](/help/getting-around) and [Labels and QR codes](/help/labels-and-qr-codes#scan-a-label-to-open-its-page) for finding a record by scanning it.
