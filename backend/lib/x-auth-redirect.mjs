/**
 * Pure helpers for the X OAuth 1.0a handoff.
 * The request token is still minted at api.twitter.com. The page the user
 * opens is twitter.com, which keeps oauth_token on the query string.
 * No force_login: an existing X session can tap Allow.
 */

const APP_AUTH = "solanavibes://auth/x";

export function getAuthorizeUrl(oauthToken) {
  return `https://twitter.com/oauth/authorize?oauth_token=${encodeURIComponent(oauthToken)}`;
}

/**
 * Allow the app deep link, a same-site path, or an absolute URL on this
 * origin (stored as a path). Anything else becomes "/".
 */
export function sanitizeReturnTo(returnTo, requestOrigin) {
  const fallback = "/";
  if (typeof returnTo !== "string") return fallback;
  const value = returnTo.trim();
  if (!value || value.length > 2048) return fallback;
  if (value.includes("\\") || value.includes("\n") || value.includes("\r")) return fallback;

  if (value.startsWith("solanavibes://")) {
    try {
      const url = new URL(value);
      if (url.protocol !== "solanavibes:") return fallback;
      if (url.hostname !== "auth") return fallback;
      if (url.pathname !== "/x" && url.pathname !== "/x/") return fallback;
      if (url.username || url.password) return fallback;
      return `${APP_AUTH}${url.search}`;
    } catch {
      return fallback;
    }
  }

  if (value.startsWith("/") && !value.startsWith("//")) {
    return value;
  }

  try {
    const url = new URL(value);
    const origin = new URL(requestOrigin);
    if (url.origin !== origin.origin) return fallback;
    if (url.protocol !== "https:" && url.protocol !== "http:") return fallback;
    return `${url.pathname}${url.search}`;
  } catch {
    return fallback;
  }
}

export function withParams(returnTo, params) {
  const safe = returnTo || "/";
  if (safe.startsWith("solanavibes://")) {
    const url = new URL(safe);
    for (const [key, param] of Object.entries(params)) {
      if (param != null) url.searchParams.set(key, String(param));
    }
    return url.toString();
  }
  const splitAt = safe.indexOf("?");
  const path = splitAt === -1 ? safe : safe.slice(0, splitAt);
  const search = new URLSearchParams(splitAt === -1 ? "" : safe.slice(splitAt + 1));
  for (const [key, param] of Object.entries(params)) {
    if (param != null) search.set(key, String(param));
  }
  const query = search.toString();
  return query ? `${path}?${query}` : path;
}

/** Send a failed login back to the claim or app, instead of the home page. */
export function authErrorReturn(returnTo, message) {
  const clipped = String(message || "try_again").slice(0, 180);
  return withParams(returnTo || "/", { error: "x_oauth", message: clipped });
}

const VIBE_HOST = "solana-vibes-seeker.vercel.app";
const VIBE_PACKAGE = "com.solanavibesseeker";

/**
 * Android intent that opens the installed Vibes app on this claim.
 * browser_fallback_url is the same web page when the app is absent.
 * The published APK already handles https://…/v/{id}.
 */
export function vibeAppIntentUrl(vibeId) {
  if (!/^[A-Za-z0-9_-]+$/.test(vibeId)) {
    throw new Error("Refusing to build an app intent for this vibe id");
  }
  const page = `https://${VIBE_HOST}/v/${vibeId}`;
  const fallback = encodeURIComponent(page);
  return `intent://${VIBE_HOST}/v/${vibeId}#Intent;scheme=https;package=${VIBE_PACKAGE};S.browser_fallback_url=${fallback};end`;
}

/**
 * Android VIEW intent that targets the X app and keeps the query string.
 * browser_fallback_url is the same https authorize URL, opened by the system
 * if the X app is not installed.
 */
export function xAppIntentUrl(authorizeUrl) {
  const url = new URL(authorizeUrl);
  if (url.protocol !== "https:" || url.hostname !== "twitter.com" || url.pathname !== "/oauth/authorize") {
    throw new Error("Refusing to build an X intent for this URL");
  }
  const fallback = encodeURIComponent(url.toString());
  return `intent://${url.host}${url.pathname}?${url.searchParams.toString()}#Intent;scheme=https;package=com.twitter.android;S.browser_fallback_url=${fallback};end`;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[char]));
}

/**
 * Page shown when the client asks for chooser=1.
 * Android tries the X app, and always offers the same-tab browser link.
 * That link stays in the browser that set the OAuth cookies.
 */
export function authChooserHtml({ authorizeUrl, tryXApp, safariHint = false }) {
  const browserHref = escapeHtml(authorizeUrl);
  const intentHref = tryXApp ? escapeHtml(xAppIntentUrl(authorizeUrl)) : "";
  const primary = tryXApp
    ? `<a class="primary" href="${intentHref}">Open X</a>`
    : `<a class="primary" href="${browserHref}">Continue to X</a>`;
  const browser = tryXApp
    ? `<a class="secondary" href="${browserHref}">Continue in this browser</a>`
    : "";

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>Connect X</title>
<style>
  body { margin: 0; background: #050505; color: #fff; font-family: -apple-system, BlinkMacSystemFont, sans-serif; }
  main { max-width: 28rem; margin: 0 auto; padding: 3rem 1.5rem; }
  h1 { font-weight: 400; font-size: 1.4rem; letter-spacing: 0.04em; }
  p { color: rgba(255,255,255,0.72); line-height: 1.45; }
  a { display: block; text-align: center; text-decoration: none; border-radius: 999px; padding: 0.9rem 1rem; margin: 0.75rem 0; }
  .primary { background: #fff; color: #050505; font-weight: 600; }
  .secondary { border: 1px solid rgba(255,255,255,0.35); color: #fff; }
</style>
</head>
<body>
<main>
  <h1>Connect X</h1>
  ${safariHint ? `<p><strong>On iPhone, open this page in Safari first.</strong> The X app's own browser drops the sign-in. Tap the share icon, choose Safari, then connect X again from the same vibe.</p>` : ""}
  <p>X opens with the account already signed in on this phone. Tap Allow and you come straight back to your vibe.</p>
  ${primary}
  ${browser}
  <p>If X shows an error, come back and use the browser button. It uses this browser's X login, not a separate sign-in sheet. Your vibe stays where it was, and you can try again.</p>
</main>
</body>
</html>`;
}
