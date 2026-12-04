/**
 * Start X OAuth 1.0a: get request token, then send the user to X.
 *
 * Without chooser=1 this is a redirect, which the published APK WebView follows.
 * chooser=1 is the new app and the claim page: try the X app, and offer the
 * same browser session if that does not return.
 */

import { NextRequest, NextResponse } from "next/server";
import {
  getRequestToken,
  getAuthorizeUrl,
  getOAuth1Config,
  X_OAUTH1_TOKEN_COOKIE,
  X_OAUTH1_SECRET_COOKIE,
  X_OAUTH1_RETURN_COOKIE,
} from "@/lib/x-oauth-1";
import { authChooserHtml, sanitizeReturnTo } from "@/lib/x-auth-redirect.mjs";

export async function GET(req: NextRequest) {
  try {
    const config = getOAuth1Config();
    const returnTo = sanitizeReturnTo(
      req.nextUrl.searchParams.get("return_to") || "/",
      req.nextUrl.origin,
    );
    const chooser = req.nextUrl.searchParams.get("chooser") === "1";

    const requestToken = await getRequestToken(config);

    if (!requestToken.oauth_token || !requestToken.oauth_token_secret) {
      throw new Error("Invalid request token response");
    }

    const authorizeUrl = getAuthorizeUrl(requestToken.oauth_token);
    const userAgent = req.headers.get("user-agent") || "";
    const tryXApp = /Android/i.test(userAgent);
    const safariHint = /iPhone|iPad|iPod/i.test(userAgent);

    console.log("[OAuth1] Redirecting to Twitter authorization");

    const res = chooser
      ? new NextResponse(authChooserHtml({ authorizeUrl, tryXApp, safariHint }), {
          status: 200,
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-store",
            "Referrer-Policy": "no-referrer",
          },
        })
      : NextResponse.redirect(authorizeUrl);

    const cookieOpts = {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 600, // 10 minutes
    };

    res.cookies.set(X_OAUTH1_TOKEN_COOKIE, requestToken.oauth_token, cookieOpts);
    res.cookies.set(X_OAUTH1_SECRET_COOKIE, requestToken.oauth_token_secret, cookieOpts);
    res.cookies.set(X_OAUTH1_RETURN_COOKIE, returnTo, cookieOpts);

    return res;
  } catch (error) {
    console.error("[OAuth1] Failed to start auth:", error);
    const message = error instanceof Error ? error.message : "unknown_error";
    return NextResponse.json(
      { error: "x_oauth", message },
      { status: 500 }
    );
  }
}
