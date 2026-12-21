import { type NextRequest, NextResponse } from "next/server";
import { isLocale } from "./lib/i18n";

/** Sends an address without a language to the visitor's own: their last choice, then the browser's. */
export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  if (isLocale(pathname.split("/")[1] ?? "")) return NextResponse.next();
  const chosen = request.cookies.get("relay_locale")?.value ?? "";
  const preferred = (request.headers.get("accept-language") ?? "")
    .split(",")
    .map((part) => part.trim().slice(0, 2).toLowerCase())
    .find(isLocale);
  const locale = isLocale(chosen) ? chosen : (preferred ?? "en");
  return NextResponse.redirect(new URL(`/${locale}${pathname === "/" ? "" : pathname}${search}`, request.url));
}

export const config = { matcher: ["/((?!api/|_next/|.*\\.).*)"] };
