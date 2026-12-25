# Switching to Cablefolio

How to bring documentation across from IT Glue, Hudu, NetBox, or spreadsheets and Visio: what imports today, what to draw again, and how to run both tools while you move.

## Before you start

Pick one client to move first: a site you know well, with a rack or two and a few dozen cable runs. Move it completely, check it against the building, and use what you learn for the rest. Nothing has to move at once; Cablefolio and your current tool can run side by side.

## From IT Glue

Export the whole account from IT Glue (the export ZIP, with passwords included), then in Cablefolio open **Settings**, then **Imports**, and choose **IT Glue export**. This import is on every paid plan, and there when you run Cablefolio yourself. Organizations, locations, contacts, configurations, passwords (sealed the moment they arrive), documents, flexible assets, and attachments come across, and every row waits in the import's review until you accept it. To bring one client's configurations into a room instead, use **Import devices** with **IT Glue configurations** as the source. See [Importing and reviewing](/help/importing).

## From Hudu

Export your data from Hudu, then in Cablefolio open **Settings**, then **Imports**, and choose **Hudu export**. This import is on every paid plan, and there when you run Cablefolio yourself. Companies and their sites, assets by layout, knowledge-base articles, and passwords (sealed the moment they arrive) come across. Websites, networks, and racks are not in Hudu's export, so add them as JSON files from its API. Every row waits in the import's review until you accept it. See [Importing and reviewing](/help/importing).

## From NetBox

Open **Settings**, then **Imports**, and choose **NetBox export**. It reads the JSON that NetBox's API returns, the CSV files its tables export, or a ZIP of either. Tenants become clients, sites become properties, and locations become rooms, with their racks, devices, VLANs, and contacts, and every row waits in the import's review. Each cable becomes a line in a note on its device, not a link, so draw the links you want to trace yourself. See [Importing and reviewing](/help/importing).

NetBox device-type definitions import as device presets, with their heights and port counts, from **Settings › Presets**. Convert NetBox's YAML files to JSON first, and choose the device type the file holds.

## From spreadsheets and Visio

A spreadsheet imports one kind of record at a time: rooms, racks, cable runs, and links into the property, with **More**, then **Import**, and devices into each room, with **Import devices**. You match the columns and see the rows before anything is written, and a row that cannot be used is listed afterward with its reason. Diagrams are not imported; the topology map is drawn from what you record, and downloads as a draw.io file.

## Running both while you move

Keep the old tool read-only for the clients you have moved, and link each client's record there to its Cablefolio page. Once a client is complete — the completeness score on its property says how complete — retire its old copy.

## Leaving Cablefolio

You can take your documentation with you at any time: as JSON, or as a ZIP with its photos and files (up to {{BACKUP_MAX_OBJECTS}} of them, and 2 GB). The main tables download as CSV or Excel, and reports as PDF or Word. Stored logins are never in an export, so read those out before you leave. There is no long-term contract and no exit fee.
