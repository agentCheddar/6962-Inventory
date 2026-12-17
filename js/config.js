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
  backend: "local",

  /** The Apps Script web app URL (Deploy > Manage deployments). Ends in /exec. */
  appsScriptUrl: "",

  /** OAuth client ID for "Sign in with Google". Ends in .apps.googleusercontent.com. */
  googleClientId: "",

  /** The team website, for the link back from the app. */
  websiteUrl: "https://team6962.com",
};
