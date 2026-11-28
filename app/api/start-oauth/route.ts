import { NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE } from "@/lib/session";
import { buildAuthorizeUrl } from "@/lib/sso";

export const dynamic = "force-dynamic";

function normalizeReturnTo(raw: string | null, basePath: string): string {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//") || raw.includes("..")) {
    return "/";
  }
  if (basePath && (raw === basePath || raw.startsWith(basePath + "/"))) {
    return raw.slice(basePath.length) || "/";
  }
  return raw;
}

export async function GET(request: NextRequest) {
  const BASE_PATH = process.env.NEXT_PUBLIC_BASE_PATH || process.env.BASE_PATH || "/facilities";
  const state = crypto.randomUUID().replaceAll("-", "");
  const returnTo = normalizeReturnTo(request.nextUrl.searchParams.get("returnTo"), BASE_PATH);
  const authorizeUrl = buildAuthorizeUrl(state);

  const res = NextResponse.redirect(authorizeUrl);
  res.headers.set("Cache-Control", "no-store, no-cache, must-revalidate, private");
  res.cookies.set(SESSION_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 0,
    expires: new Date(0),
    secure: process.env.COOKIE_SECURE === "true",
  });
  res.cookies.set("app4_oauth_state", state, { httpOnly: true, sameSite: "lax", path: "/", maxAge: 1800 });
  res.cookies.set("app4_return_to", returnTo, { httpOnly: true, sameSite: "lax", path: "/", maxAge: 1800 });
  return res;
}
