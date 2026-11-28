import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { createAppSession } from "@/lib/session";
import { checkAppAccess, exchangeCode, fetchUserInfo, verifyIdToken } from "@/lib/sso";

export async function GET(request: NextRequest) {
  const BASE_PATH = process.env.NEXT_PUBLIC_BASE_PATH || process.env.BASE_PATH || "/facilities";
  const proto = request.headers.get("x-forwarded-proto") ?? "http";
  const host = request.headers.get("host") ?? request.nextUrl.host;
  const publicOrigin = `${proto}://${host}`;
  const url = request.nextUrl;
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");

  const storedState = request.cookies.get("app4_oauth_state")?.value;
  if (!code || !state || state !== storedState) {
    if (!storedState && request.cookies.get("sso_session")?.value) {
      const existingReturn = request.cookies.get("app4_return_to")?.value ?? "/";
      const safeRet = existingReturn.startsWith("/") && !existingReturn.startsWith("//") && !existingReturn.includes("..") ? existingReturn : "/";
      const retryUrl = new URL(`${BASE_PATH}/api/start-oauth`, publicOrigin);
      retryUrl.searchParams.set("returnTo", safeRet);
      const retry = NextResponse.redirect(retryUrl);
      retry.headers.set("Cache-Control", "no-store, no-cache, must-revalidate, private");
      return retry;
    }
    const errRes = NextResponse.redirect(new URL(BASE_PATH + "/?error=state_mismatch", publicOrigin));
    errRes.headers.set("Cache-Control", "no-store, no-cache, must-revalidate, private");
    return errRes;
  }

  try {
    // 1. Identity — ask the SSO who the user is (token exchange + userinfo,
    //    id_token signature verified against the SSO JWKS).
    const tokens = await exchangeCode(code);
    await verifyIdToken(tokens.id_token);
    const user = await fetchUserInfo(tokens.access_token);

    // 2. Central application access — ask Main: is this user allowed in?
    const access = await checkAppAccess({ sub: user.sub, username: user.username });
    if (!access.allowed) {
      const res = NextResponse.redirect(new URL(BASE_PATH + "/access-denied", publicOrigin));
      res.cookies.delete("app4_oauth_state");
      return res;
    }

    // 3. Local role — App4 owns its own roles, synchronized with central APP_ADMIN.
    const isAdmin = access.role === "APP_ADMIN" || user.role === "SUPER_ADMIN";
    const effectivePrimaryRole = user.primaryRole || null;

    const localUser = await prisma.appUser.upsert({
      where: { username: user.username },
      update: {
        ssoUserId: user.sub,
        name: user.name,
        email: user.email,
        primaryRole: effectivePrimaryRole,
        ...(isAdmin ? { role: "ADMIN" } : {}),
      },
      create: {
        ssoUserId: user.sub,
        username: user.username,
        name: user.name,
        email: user.email,
        primaryRole: effectivePrimaryRole,
        role: isAdmin ? "ADMIN" : "USER",
      },
    });

    const session = await createAppSession({
      sub: user.sub,
      username: user.username,
      name: user.name,
      email: user.email,
      role: localUser.role,
      primaryRole: effectivePrimaryRole || localUser.primaryRole || "",
      ssoRole: user.role ?? "USER",
    });

    // Return the user to the page they were on before being sent to the SSO.
    const returnTo = request.cookies.get("app4_return_to")?.value ?? "/";
    const safeReturn =
      returnTo.startsWith("/") && !returnTo.startsWith("//") ? returnTo : "/";
    const res = NextResponse.redirect(
      new URL(
        safeReturn === BASE_PATH || safeReturn.startsWith(BASE_PATH + "/") ? safeReturn : BASE_PATH + safeReturn,
        publicOrigin
      )
    );
    res.headers.set("Cache-Control", "no-store, no-cache, must-revalidate, private");
    res.cookies.delete("app4_return_to");
    res.cookies.set("app4_session", session, {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 60 * 8,
      secure: process.env.COOKIE_SECURE === "true",
    });
    res.cookies.delete("app4_oauth_state");
    return res;
  } catch (err) {
    console.error("App4 SSO callback failed:", err);
    return NextResponse.redirect(new URL(BASE_PATH + "/?error=signin_failed", publicOrigin));
  }
}
