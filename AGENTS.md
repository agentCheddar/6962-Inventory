# Working on the Antares inventory app

Read this before changing anything. The people who maintain this may be new
to code, so keep changes small, plain and explained.

## Keep it simple

- **No build step, no framework, no npm.** Plain HTML, CSS and JavaScript
  modules that run as they are. Don't add a bundler or a package to save a
  few lines. The one exception is `js/vendor/`: a library copied in as a
  plain file, unchanged, when the browser can't do the job itself (jsQR
  reads QR labels on iPhones, occt-import-js reads STEP files, ONNX Runtime
  and U²-Net remove a photo's background). See `js/vendor/README.md`.
- One page per file in `js/pages/`. Shared pieces go in `js/components.js`.
- Text in the app is formal and simple: "Quantity", "Select location", "Mark as
  received". No conversational phrases ("Where does it go?", "It's here").
- Write comments for someone who has never seen the file: what it does and
  why, in plain words.

## The sheet is the database

- Column names in the code are the sheet's headers **exactly**. Renaming a
  header on the sheet means searching `js/` and `apps-script/` for the old
  name.
- The first column of every tab is its ID. Parts, Locations, Stock, Fab Queue,
  Pack List, Subsystems and BOM use 8-character codes (the ones printed on the QR labels).
- Columns whose header ends in "(auto)" are formulas. The app never writes
  them.
- Reserving a part adds a **BOM** row; **Stock** doesn't change until the part
  is really moved. `Moved` counts how many have been, `Moved to` says where.
  What's free is worked out from those (`stockSummary` in `js/store.js`).
- A BOM row's `Cut to` is a cut list in plain words: `2 x 18 1/2", 1 x 24"`.
  A piece can also say how far its first hole is from the end:
  `2 x 18 1/2" (first hole 1/4")`.
  `Cut done` says which of those are ticked, the same way. `js/cut-list.js`
  reads and writes both. `Quantity` is still whole tubes.
- A part's `Pack size` is how many come in one pack from the store, and its
  `Unit price` is the price of the whole pack. The pack size isn't part of the
  name: `splitPack` in `js/vendors.js` takes it out of the store's name.
- A custom part's `Cross section` is its thickness, and the app calls it that.
  It has to be filled in for the "CNC router" process (`makingFields` in
  `js/components.js`), so renaming that process on the Lists tab means
  changing it there too. The choices are the Lists tab's Thickness column.
- A location's `Printed label` is what its label said when it was last printed,
  a line for each label: `Bin: Hex Hubs | SB-30 | Shelf-B-2`. A label is in the
  queue when `js/labels.js` would write something else now. So nothing has to
  "add" a label to the queue, and changing what a label says (`says` in
  `LABEL_TYPES`) puts every label of that type back in it.
- A fab request's Status goes CAD in progress, CAD done, CAM done, Fabricated.
  From "CAD done" on it needs a STEP file (the `Files link` column), and
  "CAM done" can take an .SBP or .GCODE file (`CAM file`). These names are in the
  code (`js/fab-status.js` and `Code.gs`), so changing one on the Lists tab
  isn't enough. "Cancelled" is a request taken off the queue.
- Orders are the exception: they live in the team's purchasing tracker, another
  Google Sheet named on the Settings tab ("Order sheet ID", "Order tab").
  People use it directly too, so never move its columns or type over its
  formulas. It has no ID column: the app finds a row again by what's in it
  (`findOrder_` in `Code.gs`). Its email column never leaves the server.
- An order's Status goes requested, ordered (or shipped), received, homed.
  "received" adds the parts to the location in the "Receiving location ID"
  setting, and "homed" moves them out of it. The order and the stock are saved
  together (`saveTogether` in `js/store.js`, `request.inventory` in
  `saveOrders_`). Older orders say "delivered", which counts as finished.
- Part types, dropdown choices and settings are rows on the sheet. Prefer
  adding a row over adding code.
- **Never put a secret in the sheet or this repo.** `js/config.js` holds only
  the Apps Script address and the sign-in client ID, which are public by
  design. The team passcode lives only in Apps Script's Script Properties
  (`TEAM_PASSCODE`), and so do the search by photo keys (`ANTHROPIC_API_KEY`,
  `OPENAI_API_KEY`). The prototype's passcode, `sample`, isn't a secret.

## Rules that live in two places

The prototype (`js/local-backend.js`) answers exactly like the server
(`apps-script/Code.gs`). When you change one of these, change both:

- `ROLES`, `DELETABLE`, `CODE_ID_TABS`, `NUMBER_COLUMNS`, `STAMPS`
- `checkRules` / `checkRules_` (the Users-tab rules, and what a Member can't
  change on a location: `LOCATION_LEAD_COLUMNS`)
- `stillUsed` / `stillUsed_` (when a part, location or subsystem can be
  deleted), and `checkLocally` in `js/store.js` for the BOM ones
- `checkExpected` / `checkExpected_` (turning down a save when someone else
  changed the same thing first)
- The orders rules: `ORDER_ROLES`, the `ORDER_…` column lists, and
  `saveOrders_` / `saveOrders`
- The fab statuses and the file they need: `js/fab-status.js` (which the
  prototype uses) and `FAB_STATUSES` / `checkFab_`
- The STEP and CAM file checks: `uploadStep` and `uploadCam` in both, and
  `js/step-file.js` and `js/cam-file.js`
- `searchPhoto` / `searchPhoto_`: what they answer (`ids`, best first). The
  prototype has no AI, so it always answers with sample parts and says so.
- `authenticate` / `authenticate_` and the `people` action (passcode sign-in)

`js/store.js` also has `NUMBER_COLUMNS` and `STAMPS`: it shows a change on
screen before the server answers, so it formats values the same way.

`VENDOR_SITES` is in `apps-script/Code.gs` and `dev-server.py`.

## Search by photo

- The server sends the photo and the list of part names to an AI service in
  one request, and gets back line numbers from that list. Only parts that are
  really on the sheet are passed on, and a person always picks the match.
- Speed matters most here. Keep it to one request, a small photo and a very
  short answer.
- The answer starts with `seen`, one sentence on what the photo shows. Keep it
  first: the AI finds far fewer parts when it has to pick before describing.
  After changing the question, run `testPhotoSearch` before and after.
- The photo is never saved, and nothing about who took it is sent.

## Safety

- Build the page with `h()` from `js/ui.js`. It sets text with
  `textContent`, so a part name typed into the sheet can never run as HTML.
  Never use `innerHTML` with data.
- Links and photos from the sheet go through `safeLink()` / `safeImage()`.
- The server checks every change itself (who is asking, which tab, which
  role). Hiding a button in the app is a convenience, not the protection.

## Brand

Same rules as the team website (team6962/antares-website-redesign):

- The Antares yellow (`#F2DE8B`) is a **fill**, never text on a light
  background (about 1.35:1, fails contrast). Yellow buttons with navy text
  are right; yellow words on white are not.
- `--accent-mark` is the colour for small emphasis: Light Blue on light
  backgrounds, yellow inside dark ones.
- Don't invent brand colours. The palette is at the top of `css/app.css` and
  comes from the brand guide.
- A `data-scheme="dark"` block must also set `color: var(--text)`.
- Titles are Josefin Sans; copy is Libre Franklin (the web stand-in for
  Franklin Gothic).

## Never invent a fact about the team

No made-up event names, dates, counts or people in anything that could be
mistaken for real. Sample data in `js/sample-data.js` is labelled "Sample"
and uses example.com people.

## Testing a change

There is no automated test suite. Run `python3 dev-server.py`, open
<http://localhost:8962>, and click through what you changed:

- as a Member and as a Lead or Mentor (passcode `sample`, then the sign-in
  screen offers each),
- at phone width and desktop width,
- with the browser's console open: there should be no errors.

"Reset sample data" at the top of the prototype starts over.

After changing `apps-script/Code.gs`, paste it into the sheet's Apps Script
editor and deploy a new version (docs/setup.md, "Updating the server").

## Git

Work on a branch and open a pull request. Never commit straight to `main`.

**Every commit adds 1 to `VERSION` in `js/version.js`.** The number shows at
the bottom of every page, so anyone can tell which copy they're looking at.
