"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { send } from "../lib/client";
import type { Locale } from "../lib/i18n";

const YEAR = 60 * 60 * 24 * 365;
const remember = (name: string, value: string) => {
  document.cookie = `${name}=${value}; path=/; max-age=${YEAR}; samesite=lax`;
};

/** A tab: an icon over its name in the phone's bottom bar, an underlined name in the desktop header. */
export function NavLink({ href, icon, children }: { href: string; icon: ReactNode; children: ReactNode }) {
  const path = usePathname();
  // The home link is a prefix of every page, so only an exact match counts for it.
  const current = path === href || (href.split("/").length > 2 && path.startsWith(`${href}/`));
  return (
    <Link
      href={href}
      aria-current={current ? "page" : undefined}
      className={`flex min-w-0 flex-col items-center justify-center max-lg:flex-1 gap-0.5 border-transparent px-1 text-xs font-semibold max-lg:min-h-14 max-lg:border-t-3 lg:min-h-16 lg:border-y-3 lg:px-2 lg:text-sm ${
        current ? "text-brand max-lg:border-t-brand lg:border-b-brand" : "text-muted hover:text-ink"
      }`}
    >
      <svg
        width="22"
        height="22"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        className="lg:hidden"
      >
        {icon}
      </svg>
      <span className="max-w-full truncate">{children}</span>
    </Link>
  );
}

export function LanguageLink({ locale, label }: { locale: Locale; label: string }) {
  const other = locale === "en" ? "ar" : "en";
  const path = usePathname().replace(/^\/[^/]+/, `/${other}`);
  return (
    // A full page load, so the document's language and direction change with the text.
    <a
      href={path}
      lang={other}
      hrefLang={other}
      onClick={() => remember("relay_locale", other)}
      className="inline-flex min-h-11 items-center px-2 text-sm font-semibold"
    >
      {label}
    </a>
  );
}

export function ThemeToggle({ label, inMenu }: { label: string; inMenu?: boolean }) {
  const toggle = () => {
    const root = document.documentElement;
    const isDark = root.dataset.theme
      ? root.dataset.theme === "dark"
      : matchMedia("(prefers-color-scheme: dark)").matches;
    root.dataset.theme = isDark ? "light" : "dark";
    remember("relay_theme", root.dataset.theme);
  };
  if (inMenu) {
    return (
      <button type="button" onClick={toggle} className="menu-item">
        {label}
      </button>
    );
  }
  return (
    <button type="button" onClick={toggle} aria-label={label} className="grid size-11 place-items-center rounded-xl">
      <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="2" />
        <path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor" />
      </svg>
    </button>
  );
}

export function SignOut({ label, home }: { label: string; home: string }) {
  const router = useRouter();
  return (
    <button
      type="button"
      className="menu-item"
      onClick={async () => {
        if (await send("POST", "/auth/sign-out", {})) return;
        router.push(home);
        router.refresh();
      }}
    >
      {label}
    </button>
  );
}
