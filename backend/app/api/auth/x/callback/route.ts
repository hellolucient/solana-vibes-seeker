/**
 * X OAuth 1.0a callback: exchange verifier for access token (includes username!)
 */

import { NextRequest, NextResponse } from "next/server";
import {
  getAccessToken,
  getOAuth1Config,
  X_OAUTH1_TOKEN_COOKIE,
  X_OAUTH1_SECRET_COOKIE,
  X_OAUTH1_RETURN_COOKIE,
  X_USER_COOKIE,
} from "@/lib/x-oauth-1";
import { createXAuthToken } from "@/lib/x-auth-token";
import { authErrorReturn, sanitizeReturnTo } from "@/lib/x-auth-redirect.mjs";

function fail(req: NextRequest, returnTo: string, message: string) {
  const safe = sanitizeReturnTo(returnTo, req.nextUrl.origin);
  const res = NextResponse.redirect(new URL(authErrorReturn(safe, message), req.url));
  res.cookies.delete(X_OAUTH1_TOKEN_COOKIE);
  res.cookies.delete(X_OAUTH1_SECRET_COOKIE);
  res.cookies.delete(X_OAUTH1_RETURN_COOKIE);
  return res;
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const oauthToken = searchParams.get("oauth_token");
  const oauthVerifier = searchParams.get("oauth_verifier");
  const denied = searchParams.get("denied");

  const storedToken = req.cookies.get(X_OAUTH1_TOKEN_COOKIE)?.value;
  const storedSecret = req.cookies.get(X_OAUTH1_SECRET_COOKIE)?.value;
  const returnTo = sanitizeReturnTo(
    req.cookies.get(X_OAUTH1_RETURN_COOKIE)?.value || "/",
    req.nextUrl.origin,
  );

  // User denied authorization. The claim page (or app) stays in place for a retry.
  if (denied) {
    console.log("[OAuth1] User denied authorization");
    return fail(req, returnTo, "denied");
  }

  // Validate callback. A bad or missing token never becomes a session.
  if (!oauthToken || !oauthVerifier || !storedToken || !storedSecret) {
    console.error("[OAuth1] Invalid callback - missing params or cookies");
    return fail(req, returnTo, "invalid_callback");
  }

  if (oauthToken !== storedToken) {
    console.error("[OAuth1] Token mismatch");
    return fail(req, returnTo, "token_mismatch");
  }

  try {
    const config = getOAuth1Config();

    // Exchange for access token - this includes user_id and screen_name!
    const accessToken = await getAccessToken(
      config,
      storedToken,
      storedSecret,
      oauthVerifier
    );

    console.log(`[OAuth1] Successfully authenticated @${accessToken.screen_name}`);

    // Store user info in cookie (this is all we need - no API calls!)
    const userInfo = JSON.stringify({
      id: accessToken.user_id,
      username: accessToken.screen_name,
    });

    // If redirecting to app deep link, append username so app doesn't need /me
    const isAppDeepLink = returnTo.startsWith("solanavibes://");
    let redirectUrl = returnTo;
    if (isAppDeepLink && accessToken.screen_name) {
      redirectUrl = `${returnTo}${returnTo.includes("?") ? "&" : "?"}username=${encodeURIComponent(accessToken.screen_name)}`;
    } else if (!isAppDeepLink && accessToken.screen_name) {
      // Web: append signed token for iOS Safari (cookies may not persist)
      try {
        const xToken = createXAuthToken(accessToken.screen_name);
        redirectUrl = `${returnTo}${returnTo.includes("?") ? "&" : "?"}x=${encodeURIComponent(xToken)}`;
      } catch (e) {
        console.warn("[OAuth1] Could not create x token (missing X_CONSUMER_SECRET?):", e);
        // Continue without token - cookie may still work on some browsers
      }
    }

    const res = NextResponse.redirect(new URL(redirectUrl, req.url));

    // Set user cookie (this is all we need - no API calls!)
    res.cookies.set(X_USER_COOKIE, userInfo, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 60 * 60 * 24 * 7, // 7 days
    });

    // Clean up temporary cookies
    res.cookies.delete(X_OAUTH1_TOKEN_COOKIE);
    res.cookies.delete(X_OAUTH1_SECRET_COOKIE);
    res.cookies.delete(X_OAUTH1_RETURN_COOKIE);

    return res;
  } catch (error) {
    console.error("[OAuth1] Access token exchange failed:", error);
    const message = error instanceof Error ? error.message : "exchange_failed";
    return fail(req, returnTo, message);
  }
}
