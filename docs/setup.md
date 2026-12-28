# Setting up the inventory app

This connects the app to the real inventory sheet ("6962 Antares Inventory")
and puts it online. Plan on about 30 minutes the first time. You only do it
once.

People get in with a **team passcode**: they type it once on each device, then
pick their name. Nobody signs in to Google, so school accounts work without
the school approving anything. (Google sign-in is still available for later:
see "Switching to Google sign-in" at the end.)

You'll need:

- The Google account that owns the inventory sheet. Use a personal or team
  Google account, **not a school account**: school admins often turn off
  "Anyone" web apps and sharing photos by link outside the school.
- Access to this repo on GitHub.

## 1. Make a folder for photos

1. In Google Drive (signed in as the sheet's owner), make a folder called
   `Inventory photos`.
2. Open it. Its address looks like
   `https://drive.google.com/drive/folders/1AbC...xyz`. Copy the part after
   `/folders/`.
3. In the inventory sheet, on the **Settings** tab, paste it into the Value
   next to **Photo folder ID**.

Photos people take in the app go here, shared so that anyone with the link can
view them (that's how they show up in the app). STEP files for custom parts go
in a `STEP files` folder inside it, and .SBP and .GCODE files in a `CAM files`
folder, shared the same way.

## 2. Add the server to the sheet

1. Open the inventory sheet → **Extensions → Apps Script**.
2. Delete what's in `Code.gs` and paste in all of `apps-script/Code.gs` from
   this repo. Save.
3. Click the gear (**Project Settings**):
   - Tick **Show "appsscript.json" manifest file in editor**. Back in the
     editor, open `appsscript.json` and replace it with
     `apps-script/appsscript.json` from this repo. If the sheet's time zone
     (sheet: **File → Settings**) isn't `America/Los_Angeles`, change
     `timeZone` to match.
   - Under **Script Properties**, add one: name `TEAM_PASSCODE`, value the
     passcode you want the team to type.
4. Back in the editor, choose the `setUp` function in the toolbar and click
   **Run**. Google asks you to approve what the script can do (your
   Google Sheets, so it can reach the order sheet too, Drive for photos, and
   fetching vendor pages). Approve it. The log should
   say "All tabs found". This also adds the **Subsystems** and **BOM** tabs if
   the sheet doesn't have them.

**The passcode is the only lock.** Keep it out of the sheet, this repo and
anywhere public. A longer one is much harder to guess than four digits; the
server makes everyone wait 15 minutes after 30 wrong tries. To lock people
out, change it here: everyone types the new one next time.

## 3. Deploy it as a web app

1. **Deploy → New deployment** → gear → **Web app**.
2. **Execute as: Me**. **Who has access: Anyone**.

   "Anyone" means the app can reach the script without anyone signing in to
   Google. The script still checks the passcode on every request, and every
   change is made by your account and recorded on the **Log** tab.
3. **Deploy**, then copy the **Web app URL** (it ends in `/exec`).

Opening that URL in a browser should show `{"ok":true,"app":"Antares inventory",...}`.

## 4. Add people on the Users tab

On the sheet's **Users** tab, add a row for yourself: your email, your name,
Role `Mentor`, Active `Yes`. After this you can add everyone else from the
app's **Users** page.

The sign-in screen lists everyone here who is Active. Their role sets what
they can change:

- **Member**: find, add and count parts, make fab requests, use pack lists,
  and add, edit, move and swap locations.
- **Lead**: also hide or delete locations, change the floor plan, and change
  subsystems, events, the pit kit and part types.
- **Mentor** and **Admin**: everything, including Users.

Someone not on the list can choose "Name not listed" and type their name.
They get Member.

**Roles are on trust.** Anyone with the passcode can pick any name, so a
student could pick a mentor's. The Log tab shows every change and the name
it was made under, and the sheet's version history (**File → Version
history**) can undo anything.

## 5. Point the app at the sheet

In `js/config.js`, set:

```js
backend: "sheet",
signIn: "passcode",
appsScriptUrl: "https://script.google.com/macros/s/…/exec",
```

Try it on your computer first:

```bash
python3 dev-server.py
```

Open <http://localhost:8962>, type the passcode, pick your name, and add a
test part. Check that it appears on the sheet, then hide it
("Hide or delete" on its page).

(`?backend=local` at the end of the address switches back to the sample data
for that browser tab; `?backend=sheet` switches to the sheet. The sample
data's passcode is `sample`.)

## 6. Put it online

The app is a folder of plain files, so any static host works. It uses
relative paths and `#/` page addresses, so it works at any address.

**GitHub Pages:** in this repo on GitHub, **Settings → Pages** → Source
**Deploy from a branch** → choose the branch and the `/ (root)` folder →
**Save**. After a minute it's at `https://<owner>.github.io/<repo>/`.

On a free GitHub plan the repo has to be public for Pages. That's fine:
nothing in it is secret. The Apps Script address in `js/config.js` is
public by design, and the passcode lives only in Apps Script.

Share the address and the passcode with the team. On a phone, "Add to Home
Screen" makes it open like an app.

## Orders

The app's **Orders** page shows the team's purchasing tracker, which is its own
Google Sheet. To connect it:

1. Make sure the account that owns the script can **edit** the tracker.
2. Open the tracker. Its address looks like
   `https://docs.google.com/spreadsheets/d/1AbC...xyz/edit`. Copy the part
   between `/d/` and `/edit`.
3. In the inventory sheet, on the **Settings** tab, paste it next to **Order
   sheet ID**. Next to **Order tab**, type the name of the tab with this
   season's orders, exactly.
4. On the tracker, edit the **Status** column's dropdown so its choices
   include `received` and `homed`, spelled exactly like that with no spaces
   after them. Remove `delivered` from the choices: orders that already say it
   keep it, and the app lists them under **Past orders**.
5. Run `setUp` in Apps Script. The log should say "Found the order sheet". It
   also adds a location called **Receiving**, for parts that have arrived but
   aren't put away, and puts its ID next to **Receiving location ID** on the
   **Settings** tab. Rename the location to whatever the team calls that room.

The tab needs its headers in row 1. The app adds new orders under the last one
and leaves the formula columns alone. Changes show up on both sides: people can
keep using the tracker directly.

## Labels

The Labels page works at once, but it only knows which labels changed after
the **Locations** tab has a **Printed label** column. Doing "Updating the
server" below adds it.

The first time, every label is listed as "Not printed yet". Choose one:

- The labels already on the shelves are correct: select **Mark as printed**.
- Some are missing or out of date: clear the ones that are correct, print the
  rest, then select **Mark as printed**. Do the same for the correct ones.

After that, a label is listed only when something printed on it changes: a
location is added, renamed, given a new label code, or (for a bin) moved to
another shelf. Edits typed straight into the sheet count too.

Print at **actual size (100%)**, not "fit to page", or the labels come out too
small. Before printing a lot of them, print one page and check the size.

## Search by photo

The camera page always scans labels. Its **Take photo** button stays hidden
until the server has a key for an AI service. It works with Anthropic (Claude) or OpenAI (GPT). One is
enough; with both you can compare them.

1. Do "Updating the server" below, so the script has this feature.
2. A mentor makes an account and an API key at
   <https://platform.claude.com> or <https://platform.openai.com>. Both need a
   payment method. **Set a low monthly spending limit there**, such as $5.
3. In Apps Script, open **Project Settings → Script Properties** and add the
   key under one of these names:
   - `ANTHROPIC_API_KEY`
   - `OPENAI_API_KEY`

   Keep keys out of the sheet, this repo and chat. Anyone who has one can
   spend the account's money.
4. On the sheet's **Settings** tab, `setUp` added two rows:
   - **Photo search model**: `claude-haiku-5-5` (Anthropic) or `gpt-6-luna`
     (OpenAI). It has to match the key you added.
   - **Photo searches per day**: searching stops for the day after this many.
5. In the editor, choose `testPhotoSearch` in the toolbar and click **Run**. It
   searches for ten of the inventory's own store photos with each service that
   has a key. For each it logs "Found", "Right type" (the right kind of part in
   another size, which "Narrow by size" is for) or "Missed", with what the AI
   saw. This uses the key, so it costs a cent or two.
6. Reload the app. The camera page has a **Take photo** button.

With these two models a search should cost about a tenth of a cent. That is an
estimate from the length of the parts list; the account's usage page shows the
real cost.

**To choose between the models**, photograph about 30 real parts with one, then
change **Photo search model** and photograph the same parts again. Keep the one
that lists the right part more often. **Executions** in Apps Script shows the
model and the seconds for each search.

What is sent: the photo, and every part's name and type. Nothing about who is
searching is sent, and the inventory does not save the photo. The service may
keep it for a while under its own policy, so photograph only parts.

## Updating the server

After changing `apps-script/Code.gs` in this repo:

1. Paste the new file into the sheet's Apps Script editor and save. If
   `apps-script/appsscript.json` changed, paste that one too (step 2 above
   says where), and approve the new permission when Google asks.
2. Choose `setUp` in the toolbar and click **Run**. It adds any tab,
   column or dropdown the new version needs (such as **Subsystems**, **BOM**
   and the **Thickness** list) and leaves the others alone. It also changes
   the fab queue's old statuses to the new ones.
3. **Deploy → Manage deployments** → pencil icon → **Version: New version** →
   **Deploy**.

The web app address stays the same, so `js/config.js` doesn't change.

## When something goes wrong

| What you see | What to do |
| --- | --- |
| "Incorrect passcode" | Check `TEAM_PASSCODE` in Apps Script → Project Settings → Script Properties. |
| "Too many wrong passcodes" | Someone typed it wrong 30 times. Wait 15 minutes. If it keeps happening, someone may be guessing: change the passcode. |
| "TEAM_PASSCODE is not set" | Add it in Script Properties (step 2). |
| Your name isn't on the sign-in list | Add it on the Users tab with Active `Yes`, or use "Name not listed". |
| "… is inactive on the Users tab" | Set Active to `Yes` on their row. |
| "Photos and files require a Drive folder" | Fill in **Photo folder ID** on the Settings tab (step 1). |
| The BOM page says "Not set up" | Do all three steps in "Updating the server", then reload the app. |
| "The Fab Queue tab has no “CAM file” column", or a fab status won't save | Do all three steps in "Updating the server", then reload the app. |
| The Labels page says the queue "is not set up" | Do all three steps in "Updating the server", then reload the app. |
| The Orders page is missing | Fill in **Order sheet ID** on the Settings tab, and do "Updating the server". |
| "The app cannot open the order sheet" | Check the ID, and that the script's owner can edit that sheet. If it worked before the update, paste `appsscript.json` too and run `setUp`. |
| "The order sheet has no status “homed”" | Add it to the Status dropdown on the tracker (see "Orders"). |
| "No receiving location is set" | Run `setUp`, or put a location's ID next to **Receiving location ID** on the Settings tab. |
| The camera page has no **Take photo** button | Add a key that matches **Photo search model** (see "Search by photo"), then reload the app. |
| "The photo search key was not accepted" | The key is wrong, turned off, or for the other service. Check it in Script Properties. |
| "Photo search is busy" or "is not working" | **Executions** shows the service's own message. Often the account is out of credit, or **Photo search model** is misspelled. |
| Photos upload but don't show for some people | The folder's owner can't share by link outside their school. Move the sheet, folder and script to a non-school account. |
| A vendor link says the store "is not responding" | Some stores limit automated requests. Wait a minute, or fill the part in by hand. |
| A change to `Code.gs` doesn't do anything | Deploy a new version (above). Saving isn't enough. |
| Anything else | In the Apps Script editor, **Executions** (left sidebar) shows each request and any error. |

## Switching to Google sign-in

If the school later approves the app, people can sign in with Google instead,
which checks who they really are.

1. **Make a client ID.** At <https://console.cloud.google.com>, make a project.
   In **Google Auth Platform** (or **APIs & Services → OAuth consent
   screen**), fill in the app name and a support email, choose **External**,
   and **publish** it. Then **Clients → Create client → Web application**.
   Under **Authorized JavaScript origins**, add the app's address with no
   path (for example `https://<owner>.github.io`) and
   `http://localhost:8962`. Copy the **Client ID**.
2. **Script Properties:** add `GOOGLE_CLIENT_ID` with that ID.
3. **`js/config.js`:** set `signIn: "google"` and `googleClientId` to the ID.
4. **Users tab:** each person's Email must be the Google account they sign in
   with. Optionally set **Allowed email domain** on the Settings tab (for
   example `khanlabschool.org`) so anyone at the school gets Member.
5. **School accounts:** ask the school's Google Workspace admin to trust the
   app:

   > Admin console → Security → Access and data control → API controls →
   > Manage Third-Party App Access → Configure new app → search by OAuth
   > client ID → paste the Client ID → choose the users or groups →
   > **Trusted**.
   >
   > The app is the team's parts inventory. It only uses Google sign-in (name
   > and email); it doesn't read anything else in the account.

   Until then students see "Access blocked".

Remove `TEAM_PASSCODE` from Script Properties once everyone has switched, so
the passcode no longer works.
