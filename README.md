# Antares Inventory

The parts and storeroom inventory for FRC Team 6962 Antares. The data lives in a
Google Sheet; this is the web app the team uses to search it, add parts, find
where things are, run the fab queue and pack the pit cases.

- **Find a part:** the search box at the top of every page finds parts by name,
  number, spec or bin label. You can also scan a label.
- **Scan or take a photo:** the camera button in the search box opens the camera.
  It scans QR labels by itself. For a part with no label, "Take photo" sends
  what's on screen to an AI service, which lists up to six parts it could be;
  "Show on map" shows where one is kept. "Narrow by size" helps with parts
  that look alike, such as belts. "Take photo" only shows once the server has
  a key (docs/setup.md, "Search by photo").
- **Add a part:** paste the store link or part number. The name, part number, price, photo,
  type and specs fill themselves in. Tap where it lives on the map.
- **Remove a photo's background:** "Remove background" under a part's photo
  makes everything behind the part white. It runs on the phone or computer
  itself, so the photo isn't sent to any service. The first press downloads
  about 8 MB. A plain, solid-coloured surface works best.
- **Map:** a top-down plan of the room, then a front view of each rack
  with its shelves and bins. A pit case can be a map too, with its SPOs and
  drawers where they really are.
- **Fab queue:** custom parts to make. Each goes from "CAD in progress" to
  "CAD done" (needs a STEP file), "CAM done" (can take an .SBP or .GCODE file)
  and "Fabricated". Finished parts get put away into the inventory.
- **Bill of materials (BOM):** the parts each subsystem needs. Designers
  reserve parts for a subsystem; the parts stay on their shelf. Builders go
  down the list and tap "Move to bin" as they put each one, or some of them,
  in the subsystem's place. Custom parts take a process, a material (with its
  thickness for the CNC router) and a STEP file, and go to the fab queue by
  themselves; the file also gives the part its picture. Tubes,
  shafts and nut strips can list the lengths to cut them to (and how far the
  first hole is from the end); builders tick each piece, and
  the last tick moves the part.
- **Orders:** the team's purchasing tracker, shown in the app. Pick a part from
  the inventory (by name, part number or ID) and its link, part number, specs
  and price fill themselves in. Leads and mentors mark orders as ordered and
  received. Received parts are added to the Receiving location. Once someone
  homes them (puts them where they're kept), the order moves to Past orders.
  The tracker is still a normal Google Sheet: "Open the sheet" goes to it.
- **Pack lists:** what to bring to each event, where it is now, and where it
  goes in the pit cases. The pit kit copies in with one tap.
- **Labels:** prints the QR labels for bins, their shelf tags, SPOs, pit case
  drawers, shoeboxes and shelves. When a location is added, renamed or moved,
  its label joins the list by itself. "Create PDF" puts them on letter pages,
  one type on each, with faint lines to cut along.

## Try it on your computer

You need Python 3 (already on a Mac).

```bash
python3 dev-server.py
```

Then open one of these:

- <http://localhost:8962/?backend=sheet>: your copy of the code, working on
  the **real sheet** (sign in with the team passcode). Saves are real. Reload
  the page to see a code change; no need to push to GitHub first.
- <http://localhost:8962/?backend=local>: the **local prototype**. It uses
  sample data kept only in your browser, and nothing touches the real sheet.
  The passcode is `sample`; then pick a test person (Member, Lead or Mentor)
  to see what each role can do. "Reset sample data" at the top puts
  everything back.

The choice sticks to that browser tab until it's closed.

### On your phone

```bash
python3 dev-server.py --phone
```

It prints an address like `http://192.168.1.23:8962/?backend=sheet`. Open it
on a phone on the same Wi-Fi. If the Mac asks whether Python may accept
incoming connections, choose Allow. Scanning with the camera only works on the
live site (phones allow the camera on `https://` pages only), so type codes
when testing this way.

The sample data is the team's real storeroom racks and bins (from the old
AppSheet sheet) and real WCP products. Stock counts, the floor-plan layout,
the test people, and everything named "Sample" are made up.

## Connect it to the real sheet

See [docs/setup.md](docs/setup.md). In short: add `apps-script/Code.gs` to the
inventory sheet, set a team passcode in its Script Properties, deploy it as a
web app, and put its address in `js/config.js`.

People get in with the **team passcode** (typed once per device) and pick
their name from the Users tab. There's no Google sign-in, so school accounts
need no approval. Roles are on trust: anyone with the passcode can pick any
name, and the Log tab records every change. Google sign-in can be switched
on later (docs/setup.md, last section).

## How it fits together

```
Browser (this repo, any static host)        Google
┌────────────────────────────┐   POST     ┌──────────────────────────┐
│ index.html, css/, js/      │ ─────────▶ │ Apps Script web app      │
│ passcode + "who are you?"  │  passcode  │ (apps-script/Code.gs)    │
└────────────────────────────┘            │  checks the passcode     │
                                          │  and the Users tab       │
                                          │  reads/writes the sheet  │
                                          │  saves photos to Drive   │
                                          └──────────────────────────┘
```

- **No build step.** Plain HTML, CSS and JavaScript modules. Edit a file,
  reload the page.
- **The sheet is the database.** Column names in the code are the sheet's
  headers exactly. Part types, dropdown choices and settings are rows on the
  sheet, so most changes need no code at all.
- **Paths are relative and pages use `#/` addresses**, so the app works at any
  address: its own GitHub Pages site, a sub-folder of the team website, or
  localhost.

| File | What it does |
| --- | --- |
| `index.html` | The page. Loads the fonts, `css/app.css` and `js/main.js`. |
| `css/app.css` | All the styles. Brand colours and fonts are at the top. |
| `js/config.js` | Which backend to use, how people sign in, the Apps Script address. |
| `js/main.js` | Sign-in, the header and menus, and the list of pages. |
| `js/nav.js` | The pages in the menus, and the four in the phone's bottom bar. |
| `js/pages/*.js` | One file per page: parts, part, part form, locations, bom, fab, orders, pack, labels, users, scan, photo. |
| `js/bom.js`, `js/step-file.js` | Reserving parts for a subsystem and moving them to it, and uploading STEP files. |
| `js/fab-status.js`, `js/cam-file.js` | The fab queue's statuses and the file they need, and uploading CAM files. |
| `js/orders.js` | Reading the order sheet, and the dialogs for asking for a part and changing an order. |
| `js/photo-search.js` | Search by photo. `js/pages/scan.js` takes the photo, `js/pages/photo.js` shows the results, and `searchPhoto_` in `Code.gs` asks the AI. |
| `js/labels.js`, `js/label-pdf.js`, `js/qr.js` | Which locations have a label, what it says and when it needs printing again; drawing the labels into a PDF; making the QR codes. |
| `js/cut-list.js` | The lengths to cut tubes and shafts to: reading them ("18 1/2", "4 ft", "450 mm"), showing them, and working out how many whole ones they need. |
| `js/step-preview.js`, `js/step-worker.js` | Draws a picture of a custom part from its STEP file, once, when the file is picked. It's saved as the part's photo (its link ends in `#step`) unless someone chose a photo by hand. |
| `js/picker.js` | The storeroom map: floor plan, rack front view, and the "where does it go?" picker. |
| `js/fit-names.js` | Shrinks the names on the map until they fit their boxes. |
| `js/store.js` | The app's copy of the sheet, plus lookups like "what's in this bin". |
| `js/search-bar.js` | The part search box in the top bar, and the results that drop down from it. |
| `js/updates.js` | Checks the sheet for other people's changes, and the button at the top that shows them. |
| `js/vendors.js` | Reading a vendor link or looking up a store's part number: Shopify stores, then product data on the page. Guesses type and specs from the name. |
| `js/components.js`, `js/ui.js` | Shared pieces: cards, breadcrumbs, the count stepper, the photo picker, dialogs. |
| `js/background.js`, `js/background-worker.js` | "Remove background" on the photo picker: finds the part with a small AI model that runs on the device, and makes the rest white. |
| `js/photo-zoom.js` | Zooms each photo to the part in it. A zoom set by hand is kept at the end of the photo's link on the sheet (`#zoom=…`). |
| `js/api.js` | Sends requests to Apps Script, or to `js/local-backend.js` in the prototype. |
| `js/local-backend.js`, `js/sample-data.js` | The prototype's stand-in for the sheet. |
| `apps-script/Code.gs` | The server, inside the Google Sheet. |
| `js/vendor/` | Libraries copied in unchanged: jsQR, which scans QR labels on iPhones, and occt-import-js, which reads STEP files. |
| `dev-server.py` | Runs the app locally and fetches vendor pages for it. |

## Common changes

| To… | Do this |
| --- | --- |
| Add a part type, or change its spec fields or name template | Edit the **Part Types** tab. No code. |
| Add a dropdown choice (a material, a thickness, a bore, a fab process…) | Add it to its column on the **Lists** tab. No code. |
| Let someone sign in | Give them the passcode, and add them on the **Users** tab (or the app's Users page) so they can pick their name. |
| Change the passcode | Apps Script → Project Settings → Script Properties → `TEAM_PASSCODE`. Everyone types the new one next time. |
| Add or rename a rack, shelf or bin | On the map: "Add location" and "Edit". |
| Rearrange the floor plan, or hide or delete a location | On the map, as a Lead or Mentor: "Edit layout" on the storeroom or a pit case, or **Edit** → "More details". |
| Change the storeroom's shape | "Edit" on the storeroom, then "More details": room width and length, in map squares. |
| Show a pit case on the storeroom map | On the **Locations** tab, set the case's Parent to the storeroom's ID, then drag it into place with "Edit layout". |
| Show a pit case as a map, so its SPOs and drawers can be dragged around | Set the case's **Child view** to `Floor plan`, and put its SPOs and drawers right in it (their Parent is the case). Drag them into place with "Edit layout". |
| Show a section as fixed columns and rows, all at once (like the shoeboxes) | Set its **Child view** to `Grid`. Each thing inside gets **Layout X** (column) and **Layout Y** (row). |
| Draw shelves side by side as columns, with their boxes stacked in each | Set its **Child view** to `Columns`. |
| Turn a rack's name sideways on the storeroom map | **Edit layout**, tap the ⟳ corner of the rack, **Save**. It's stored as **Vertical label** = Yes. |
| Choose the four buttons in your phone's bottom bar | **Menu** (bottom right) → **Settings**. Saved on that phone only. Every other page is under **Menu**. |
| Make text bigger or smaller on your own phone or computer | Your initials (top right) → **Settings**. Saved on that device only. The sizes are CSS variables (`--size-all`, `--size-titles`, `--size-small`, `--size-map`) set by `js/text-size.js`. |
| Make a bin draw wider or narrower | Labels starting SB, MB and LB are drawn small, medium and large. Any bin's **Layout W** on the Locations tab overrides that (1 small, 1.5 medium, 2 large). |
| Let the app read another vendor's links | Add the site to `VENDOR_SITES` in `apps-script/Code.gs` **and** `dev-server.py`. |
| Add a store people can look up by part number | Add a row to `PART_NUMBER_STORES` in `js/vendors.js` (and its site to `VENDOR_SITES`, as above). |
| Add a subsystem, or change where its parts go | As a Lead or Mentor: **BOM** → "New subsystem", or "Edit" on its page. |
| Start a new season's orders | On the **Settings** tab, change **Order tab** to the new tab's name (and **Order sheet ID** if it's a new sheet). |
| Add a store, priority or status to orders | Add it to the dropdown on the order sheet, and to the matching "Order …" column on the **Lists** tab, spelled the same. |
| Let another kind of part have lengths to cut | On the **Part Types** tab, put it in the "Raw stock" group with **Length** (and not Width) in its Fields. |
| See parts that are on a shelf but not in a bin | On the map, under the shelf's bins: "loose parts". Putting a part on a shelf shows a warning, but is allowed. |
| Move a bin to another shelf | Open it on the map → **Move** → pick the new shelf → "Move here". Its QR label keeps working. |
| Change a label's size | `LABEL_TYPES` in `js/labels.js` (inches, and how many fit on a page). Where things go on it: `DRAW` in `js/label-pdf.js`. |
| Change which AI search by photo uses | **Photo search model** on the Settings tab. See docs/setup.md, "Search by photo". |
| Print a label again (lost or damaged) | **Labels** → "Show unchanged labels", then select it. |
| Change what each role can do | `ROLES` (and `ORDER_ROLES`) in `apps-script/Code.gs` **and** `js/local-backend.js`. |
| Add a page | Write `js/pages/<name>.js`, then add it to `ROUTES` in `js/main.js`. |

After changing `apps-script/Code.gs`, paste it into the sheet's Apps Script
editor and deploy a new version (docs/setup.md, "Updating the server").

## Not done yet

- **Onshape.** Fab requests hold an Onshape link; nothing reads the robot
  assembly automatically yet.
- **Printing QR labels for parts.** Locations have them (the Labels page).
- **Moving the old data in.** The real sheet is still empty, so the map has
  nothing to show until the Locations tab is filled. The racks, shelves and
  bins in the prototype came from the old AppSheet sheet and could be
  imported.
- **Live sheet mode hasn't been tested end to end**: it needs the Apps Script
  deployment from docs/setup.md. The server code was tested against a mock
  spreadsheet.

Maintainers and AI assistants: read [AGENTS.md](AGENTS.md) first.
