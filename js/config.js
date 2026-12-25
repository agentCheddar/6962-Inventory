/**
 * App settings. This is the only file to change when connecting the app to
 * the real Google Sheet. docs/setup.md walks through every step.
 */
export const CONFIG = {
  /**
   * Where the data comes from.
   *   "local" – a prototype that runs entirely in this browser, with sample
   *             data. Nothing is sent anywhere. Good for trying changes.
   *   "sheet" – the real inventory: the Google Sheet, through Apps Script.
   *
   * Adding ?backend=local or ?backend=sheet to the address overrides this for
   * one browser tab, which is handy for testing.
   */
  backend: "sheet",

  /**
   * How people get in.
   *   "passcode" – type the team passcode once on each device, then pick
   *                your name. No Google sign-in, so school accounts work
   *                without the school approving anything. The passcode is
   *                set in Apps Script (TEAM_PASSCODE), never in this file.
   *   "google"   – Sign in with Google (needs googleClientId below, and the
   *                school's approval for student accounts).
   */
  signIn: "passcode",

  /** The Apps Script web app URL (Deploy > Manage deployments). Ends in /exec. */
  appsScriptUrl: "https://script.google.com/macros/s/AKfycbyybJWG2n31MsLJUlssrCFFLbew-j0TrynBpx09hcUkxKc0sdt41vT45wlV5pTm1jLF/exec",

  /** OAuth client ID for "Sign in with Google" (signIn: "google" only). Ends in .apps.googleusercontent.com. */
  googleClientId: "",

  /** Where this app is online. Orders link back to their part with it. */
  appUrl: "https://agentcheddar.github.io/6962-Inventory/",

  /** The team website, for the link back from the app. */
  websiteUrl: "https://team6962.com",
};
