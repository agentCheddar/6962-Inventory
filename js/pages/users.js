/**
 * Who can sign in. Mentors and admins only. Students sign in with their
 * school Google account; mentors can use any Google account.
 */
import { SIGN_IN } from "../api.js";
import { h, icon, field, select, openModal, toast, collator } from "../ui.js";
import { pageBand } from "../components.js";
import { can, list, save, saveQuietly, store, users } from "../store.js";
import { refresh } from "../router.js";

const ROLE_HELP = {
  Member: "Find parts, add parts, change counts, fab requests, pack lists.",
  Lead: "Everything a member can do, plus locations, events, the pit kit and part types.",
  Mentor: "Everything, including this page.",
  Admin: "Everything, including this page.",
};

export default function usersPage(main) {
  if (!can("Users")) {
    main.append(pageBand({ title: "Users" }), h("div", { class: "shell page" }, h("div", { class: "empty" }, h("strong", {}, "Mentors and admins only"), "Ask a mentor if someone needs access.")));
    return;
  }
  const roles = list("Role");
  const rows = users()
    .slice()
    .sort((a, b) => (a.Active !== "Yes") - (b.Active !== "Yes") || collator.compare(a.Name || a.Email, b.Name || b.Email));

  main.append(
    pageBand({
      eyebrow: "Access",
      title: "Users",
      lede:
        SIGN_IN === "passcode"
          ? "Everyone with the team passcode picks their name from this list, and their role sets what they can change. Turning someone off keeps their history."
          : "Only the people on this list can sign in. Turning someone off keeps their history.",
      actions: [h("button", { type: "button", class: "button button-primary", onclick: () => addUser(roles) }, icon("plus"), "Add someone")],
    }),
    h(
      "div",
      { class: "shell-wide page stack" },
      h(
        "div",
        { class: "notice" },
        icon("info"),
        h(
          "div",
          {},
          ...(SIGN_IN === "passcode"
            ? [
                h("strong", {}, "Roles are on trust: "),
                "anyone with the passcode can pick any name. To lock people out, change TEAM_PASSCODE in Apps Script (docs/setup.md). The Log tab records every change.",
              ]
            : [
                h("strong", {}, "Student school accounts: "),
                "if a student sees “Access blocked” when signing in, the school's Google Workspace admin has to allow this app. docs/setup.md has the exact steps to send them.",
              ]),
        ),
      ),
      h(
        "div",
        { class: "table-wrap" },
        h(
          "table",
          { class: "table" },
          h("thead", {}, h("tr", {}, h("th", {}, "Name"), h("th", {}, "Email"), h("th", {}, "Role"), h("th", {}, "Can sign in"))),
          h(
            "tbody",
            {},
            rows.map((u) =>
              h(
                "tr",
                {},
                h("td", {}, u.Name || "—"),
                h("td", { class: "mono" }, u.Email),
                h(
                  "td",
                  {},
                  select(roles, u.Role || "Member", {
                    "aria-label": `Role for ${u.Email}`,
                    disabled: u.Email.toLowerCase() === store.user.email,
                    onchange: async (e) => {
                      await saveQuietly([{ tab: "Users", action: "update", id: u.Email, values: { Role: e.target.value } }]);
                      toast(`${u.Name || u.Email} is now a ${e.target.value}.`);
                    },
                  }),
                ),
                h(
                  "td",
                  {},
                  h(
                    "button",
                    {
                      type: "button",
                      class: "check",
                      "aria-pressed": String(u.Active === "Yes"),
                      disabled: u.Email.toLowerCase() === store.user.email,
                      onclick: async () => {
                        await saveQuietly([{ tab: "Users", action: "update", id: u.Email, values: { Active: u.Active === "Yes" ? "" : "Yes" } }]);
                        refresh();
                      },
                    },
                    h("span", { class: "box" }, icon("check")),
                    u.Active === "Yes" ? "Yes" : "No",
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
      h(
        "dl",
        { class: "specs card" },
        roles.map((role) => [h("dt", {}, h("strong", {}, role)), h("dd", {}, ROLE_HELP[role] || "")]),
      ),
    ),
  );
}

function addUser(roles) {
  const email = h("input", { type: "email", placeholder: "name@khanlabschool.org", autocomplete: "off" });
  const name = h("input", { type: "text" });
  const role = select(roles, "Member");
  openModal({
    title: "Add someone",
    content: h(
      "div",
      { class: "form-grid" },
      field(SIGN_IN === "passcode" ? "Email" : "Google account email", email, {
        required: true,
        wide: true,
        hint: SIGN_IN === "passcode" ? "Their school or personal email. It's the row's ID; nobody signs in with it." : "The address they sign in to Google with.",
      }),
      field("Name", name),
      field("Role", role),
    ),
    actions: [
      { label: "Cancel", run: (m) => m.close() },
      {
        label: "Add",
        primary: true,
        run: async (m) => {
          const address = email.value.trim().toLowerCase();
          if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(address)) {
            email.setAttribute("aria-invalid", "true");
            return email.focus();
          }
          try {
            await save([{ tab: "Users", action: "add", values: { Email: address, Name: name.value, Role: role.value, Active: "Yes" } }]);
            m.close();
            toast(`${name.value || address} can sign in now.`);
            refresh();
          } catch (error) {
            toast(error.message, { error: true });
          }
        },
      },
    ],
  });
  email.focus();
}
