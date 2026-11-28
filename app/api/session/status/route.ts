import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { SESSION_COOKIE, verifyAppSessionFull } from "@/lib/session";
import { CLIENT_ID, CLIENT_SECRET, SSO_BASE_URL } from "@/lib/sso";

function noStoreJson(body: unknown, expireAppSession = false) {
  const res = NextResponse.json(body);
  res.headers.set("Cache-Control", "no-store, no-cache, must-revalidate, private");
  if (expireAppSession) {
    res.cookies.set(SESSION_COOKIE, "", {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: 0,
      expires: new Date(0),
      secure: process.env.COOKIE_SECURE === "true",
    });
  }
  return res;
}

export async function GET() {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  const meta = token ? await verifyAppSessionFull(token) : null;
  const ssoSession = store.get("sso_session")?.value;

  if (!ssoSession) {
    return noStoreJson({ valid: false, reason: "no_sso_session", hasSsoSession: false }, Boolean(token));
  }

  try {
    const checkRes = await fetch(`${SSO_BASE_URL}/api/session/check`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        client_id: CLIENT_ID,
        client_secret: CLIENT_SECRET,
        ssoSession,
      }),
      cache: "no-store",
    });
    const data = checkRes.ok ? await checkRes.json() : { valid: false };
    if (data.valid !== true) {
      return noStoreJson({ valid: false, reason: "sso_session_invalid", hasSsoSession: false }, Boolean(token));
    }
    if (!meta) {
      return noStoreJson({ valid: false, reason: "no_app_session", hasSsoSession: true });
    }

    const appUsername = meta.user?.username ?? "";
    const sameUser =
      typeof data.username !== "string" ||
      data.username.toLowerCase() === appUsername.toLowerCase();

    if (!sameUser) {
      return noStoreJson({ valid: false, reason: "sso_user_changed", hasSsoSession: true }, true);
    }

    return noStoreJson({
      valid: true,
      idleTimeoutMinutes: data.idleTimeoutMinutes,
      idleTimeoutMs: data.idleTimeoutMs,
    });
  } catch {
    // SSO unreachable — do not sign the user out over a transient network error.
    return noStoreJson({ valid: Boolean(meta), reason: "sso_unreachable" });
  }
}
