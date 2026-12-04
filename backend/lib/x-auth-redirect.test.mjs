import test from "node:test";
import assert from "node:assert/strict";
import {
  getAuthorizeUrl,
  sanitizeReturnTo,
  authErrorReturn,
  xAppIntentUrl,
  vibeAppIntentUrl,
  authChooserHtml,
} from "./x-auth-redirect.mjs";

const ORIGIN = "https://solana-vibes-seeker.vercel.app";

test("authorize URL is twitter.com with only the request token", () => {
  const url = new URL(getAuthorizeUrl("req token/+=&"));
  assert.equal(url.origin, "https://twitter.com");
  assert.equal(url.pathname, "/oauth/authorize");
  assert.equal(url.searchParams.get("oauth_token"), "req token/+=&");
  assert.equal(url.searchParams.get("force_login"), null);
  assert.equal(url.hostname.includes("api."), false);
});

test("return_to allowlist keeps claim paths, the app link, and this origin", () => {
  assert.equal(sanitizeReturnTo("/v/t36yphcq", ORIGIN), "/v/t36yphcq");
  assert.equal(sanitizeReturnTo("/check?ok=1", ORIGIN), "/check?ok=1");
  assert.equal(
    sanitizeReturnTo("solanavibes://auth/x", ORIGIN),
    "solanavibes://auth/x",
  );
  assert.equal(
    sanitizeReturnTo(`${ORIGIN}/v/t36yphcq`, ORIGIN),
    "/v/t36yphcq",
  );
  assert.equal(sanitizeReturnTo("https://evil.example/v/1", ORIGIN), "/");
  assert.equal(sanitizeReturnTo("//evil.example", ORIGIN), "/");
  assert.equal(sanitizeReturnTo("javascript:alert(1)", ORIGIN), "/");
  assert.equal(sanitizeReturnTo("solanavibes://auth/other", ORIGIN), "/");
});

test("a failed login returns to the same claim and can be retried", () => {
  const back = authErrorReturn("/v/t36yphcq", "denied");
  const url = new URL(back, ORIGIN);
  assert.equal(url.pathname, "/v/t36yphcq");
  assert.equal(url.searchParams.get("error"), "x_oauth");
  assert.equal(url.searchParams.get("message"), "denied");

  const app = new URL(authErrorReturn("solanavibes://auth/x", "denied"));
  assert.equal(app.protocol, "solanavibes:");
  assert.equal(app.hostname, "auth");
  assert.equal(app.pathname, "/x");
  assert.equal(app.searchParams.get("error"), "x_oauth");
});

test("the X app intent keeps the token and falls back to the same https URL", () => {
  const authorize = getAuthorizeUrl("abc123");
  const intent = xAppIntentUrl(authorize);
  assert.match(intent, /^intent:\/\/twitter\.com\/oauth\/authorize\?oauth_token=abc123#Intent;/);
  assert.match(intent, /package=com\.twitter\.android/);
  assert.match(intent, /scheme=https/);
  const fallback = decodeURIComponent(intent.split("S.browser_fallback_url=")[1].replace(/;end$/, ""));
  assert.equal(fallback, authorize);
  assert.throws(() => xAppIntentUrl("https://api.x.com/oauth/authorize?oauth_token=abc"));
});

test("chooser offers the X app and a same-browser continuation", () => {
  const authorize = getAuthorizeUrl("abc123");
  const html = authChooserHtml({ authorizeUrl: authorize, tryXApp: true });
  assert.match(html, /package=com\.twitter\.android/);
  assert.match(html, /Continue in this browser/);
  assert.match(html, new RegExp(authorize.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.equal(html.includes("force_login"), false);
  assert.equal(html.includes("api.twitter.com"), false);

  const desktop = authChooserHtml({ authorizeUrl: authorize, tryXApp: false });
  assert.equal(desktop.includes("intent://"), false);
  assert.match(desktop, /Continue to X/);
  assert.equal(desktop.includes("Safari"), false);

  const iphone = authChooserHtml({ authorizeUrl: authorize, tryXApp: false, safariHint: true });
  assert.match(iphone, /open this page in Safari first/);
});

test("Android claim button opens the Vibes app on this vibe and falls back to the page", () => {
  const intent = vibeAppIntentUrl("t36yphcq");
  assert.match(intent, /^intent:\/\/solana-vibes-seeker\.vercel\.app\/v\/t36yphcq#Intent;/);
  assert.match(intent, /scheme=https/);
  assert.match(intent, /package=com\.solanavibesseeker/);
  const fallback = decodeURIComponent(intent.split("S.browser_fallback_url=")[1].replace(/;end$/, ""));
  assert.equal(fallback, "https://solana-vibes-seeker.vercel.app/v/t36yphcq");
  assert.throws(() => vibeAppIntentUrl("../etc"));
});
