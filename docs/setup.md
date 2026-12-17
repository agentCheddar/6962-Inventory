# Setting up the inventory app

This connects the app to the real inventory sheet ("6962 Antares Inventory")
and puts it online. Plan on about an hour the first time. You only do it once.

You'll need:

- The Google account that owns the inventory sheet. A **team** Google account
  (not a student's school account) is best: school accounts often can't share
  photos by link with people outside the school, such as mentors.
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
view them (that's how they show up in the app).

## 2. Make a Google sign-in client ID

This is what lets people sign in with Google. It is not a secret.

1. Go to <https://console.cloud.google.com> and make a new project, for
   example `Antares Inventory`.
2. Open **Google Auth Platform** (or **APIs & Services → OAuth consent
   screen**). Fill in the app name and a support email. For the audience,
   choose **External**. Then **publish the app** ("In production"). The app
   only asks for a person's name and email, so Google doesn't need to review
   it.
3. Go to **Clients** (or **Credentials**) → **Create client** → **Web
   application**.
4. Under **Authorized JavaScript origins**, add the address the app will be
   served from, with no path, for example:
   - `https://team6962.github.io` (GitHub Pages), or the team's own domain if
     the site uses one
   - `http://localhost:8962` (so you can test on your computer)

   No redirect addresses are needed.
5. Create it and copy the **Client ID** (it ends in
   `.apps.googleusercontent.com`).

## 3. Add the server to the sheet

1. Open the inventory sheet → **Extensions → Apps Script**.
2. Delete what's in `Code.gs` and paste in all of `apps-script/Code.gs` from
   this repo. Save.
3. Click the gear (**Project Settings**):
   - Tick **Show "appsscript.json" manifest file in editor**. Back in the
     editor, open `appsscript.json` and replace it with
     `apps-script/appsscript.json` from this repo. If the sheet's time zone
     (sheet: **File → Settings**) isn't `America/Los_Angeles`, change
     `timeZone` to match.
   - Under **Script Properties**, add one: name `GOOGLE_CLIENT_ID`, value the
     Client ID from step 2.
4. Back in the editor, choose the `setUp` function in the toolbar and click
   **Run**. Google asks you to approve what the script can do (this sheet,
   Drive for photos, and fetching vendor pages). Approve it. The log should
   say "All tabs found".

## 4. Deploy it as a web app

1. **Deploy → New deployment** → gear → **Web app**.
2. **Execute as: Me**. **Who has access: Anyone**.

   "Anyone" is needed because the website talks to the script directly. The
   script doesn't trust that: it checks every request's Google sign-in, then
   looks the person up on the **Users** tab.
3. **Deploy**, then copy the **Web app URL** (it ends in `/exec`).

Opening that URL in a browser should show `{"ok":true,"app":"Antares inventory",...}`.

## 5. Add yourself on the Users tab

On the sheet's **Users** tab, add a row with your Google email, your name,
Role `Mentor`, Active `Yes`. After this you can add everyone else from the
app's **Users** page.

Members can find, add and count parts, make fab requests and use pack lists.
Leads can also change locations, events, the pit kit and part types. Mentors
and Admins can do everything, including Users.

## 6. Point the app at the sheet

In `js/config.js`:

```js
export const CONFIG = {
  backend: "sheet",
  appsScriptUrl: "https://script.google.com/macros/s/…/exec",
  googleClientId: "….apps.googleusercontent.com",
  websiteUrl: "https://team6962.com",
};
```

Try it on your computer first:

```bash
python3 dev-server.py
```

Open <http://localhost:8962>, sign in, and add a test part. Check that it
appears on the sheet, then archive it.

(`?backend=local` at the end of the address switches back to the sample data
for that browser tab; `?backend=sheet` switches to the sheet.)

## 7. Put it online

The app is a folder of plain files, so any static host works. It uses
relative paths and `#/` page addresses, so it works at any address.

**Recommended: its own repo on GitHub Pages.** Push this repo to the team6962
organization (for example `team6962/inventory`), then in the repo's
**Settings → Pages**, deploy from the `main` branch, root folder. It's served
at `https://team6962.github.io/inventory/`, or under the team's own domain if
the organization's Pages site uses one. Add that origin to the client ID in
step 2.

**Or: inside the website.** Copy `index.html`, `css/`, `js/` and `assets/`
into the website repo's `public/inventory/`. It's then served at the
website's address plus `/inventory/`. This keeps one repo, but every
inventory change goes through the website's review and build.

Either way, link to it from the website's team-only navigation
(`internalNavigation` in the website's `lib/site-navigation.ts`), in a pull
request on the website repo.

## 8. Student school accounts

Many school Google accounts, especially for students under 18, can't sign in
to an app the school hasn't approved. They see "Access blocked" or "This app
isn't approved". Mentors' personal Gmail accounts aren't affected.

Ask the school's Google Workspace admin to trust the app. What to send them:

> Admin console → Security → Access and data control → API controls →
> Manage Third-Party App Access → Configure new app → search by OAuth client
> ID → paste `<the Client ID from step 2>` → choose the users or groups →
> **Trusted**.
>
> The app is the team's parts inventory. It only uses Google sign-in (name and
> email); it doesn't read anything else in the account.

Until then, students can't sign in with their school account.

## Updating the server

After changing `apps-script/Code.gs` in this repo:

1. Paste the new file into the sheet's Apps Script editor and save.
2. **Deploy → Manage deployments** → pencil icon → **Version: New version** →
   **Deploy**.

The web app address stays the same, so `js/config.js` doesn't change.

## When something goes wrong

| What you see | What to do |
| --- | --- |
| "… isn't on the Users tab yet" | Add their Google email on the Users tab, with Active `Yes`. |
| "Access blocked" when a student signs in | Step 8: the school has to trust the app. |
| "That sign-in was for a different app" | `GOOGLE_CLIENT_ID` in Script Properties doesn't match `googleClientId` in `js/config.js`. |
| The Google button doesn't appear, or says the origin isn't allowed | Add the site's address to **Authorized JavaScript origins** (step 2). Changes can take a few minutes. |
| "Photos need a Drive folder" | Fill in **Photo folder ID** on the Settings tab (step 1). |
| Photos upload but don't show for some people | The folder's owner can't share by link outside their school. Move the sheet, folder and script to a team account. |
| A vendor link says the store is "turning away automatic lookups" | Some stores limit automated requests. Wait a minute, or fill the part in by hand. |
| A change to `Code.gs` doesn't do anything | Deploy a new version (above). Saving isn't enough. |
| Anything else | In the Apps Script editor, **Executions** (left sidebar) shows each request and any error. |
