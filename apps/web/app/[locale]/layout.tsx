import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import "../globals.css";
import { LanguageLink, NavLink, SignOut, ThemeToggle } from "../../components/shell";
import { getMe } from "../../lib/api";
import { dirOf, getDictionary, isLocale } from "../../lib/i18n";

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  return {
    metadataBase: new URL(process.env.WEB_ORIGIN ?? "http://localhost:3000"),
    title: { default: "Relay", template: "%s · Relay" },
    description: getDictionary(locale).tagline,
  };
}

export default async function Layout({ children, params }: Props & { children: ReactNode }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const t = getDictionary(locale);
  const [me, jar] = await Promise.all([getMe(), cookies()]);
  const theme = jar.get("relay_theme")?.value;
  const home = `/${locale}`;

  return (
    <html
      lang={locale}
      dir={dirOf(locale)}
      {...((theme === "light" || theme === "dark") && { "data-theme": theme })}
      suppressHydrationWarning
    >
      <body>
        <a href="#content" className="btn btn-primary absolute start-4 top-2 z-10 not-focus:sr-only">
          {t.skip}
        </a>
        <header className="border-b border-line bg-surface">
          <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-x-4 px-4">
            <Link href={home} className="flex min-h-14 items-center gap-2">
              <svg width="30" height="30" viewBox="0 0 30 30" aria-hidden="true">
                <rect width="30" height="30" rx="8" fill="#102C36" />
                <path
                  d="M8 20 L14 10 L17 15 L22 9"
                  stroke="#3FD0B6"
                  strokeWidth="2.6"
                  fill="none"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              <span className="font-display text-xl font-bold tracking-tight">Relay</span>
            </Link>
            <div className="ms-auto flex flex-wrap items-center gap-2 py-1 sm:order-last">
              <LanguageLink locale={locale} label={t.language} />
              <ThemeToggle label={t.theme} />
              {me ? (
                <SignOut label={t.signOut} home={home} />
              ) : (
                <Link href={`${home}/sign-in`} className="btn">
                  {t.signIn}
                </Link>
              )}
            </div>
            {me && (
              <nav aria-label={t.mainNav} className="-mx-2 flex flex-wrap max-sm:w-full">
                <NavLink href={home}>{t.home}</NavLink>
                <NavLink href={`${home}/networks`}>{t.networks}</NavLink>
                <NavLink href={`${home}/jobs`}>{t.jobs}</NavLink>
                <NavLink href={`${home}/messages`}>{t.messages}</NavLink>
                <NavLink href={`${home}/in/${me.profile.handle}`}>{t.me}</NavLink>
              </nav>
            )}
          </div>
        </header>
        <main id="content" tabIndex={-1} className="mx-auto max-w-3xl px-4 py-6 outline-none">
          {children}
        </main>
      </body>
    </html>
  );
}
