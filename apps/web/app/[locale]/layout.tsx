import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import "../globals.css";
import { LanguageLink, NavLink, SignOut, ThemeToggle } from "../../components/shell";
import { getMe, getNotifications } from "../../lib/api";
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
  const [me, jar, news] = await Promise.all([getMe(), cookies(), getNotifications()]);
  const unread = news?.unread ?? 0;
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
              {me && (
                <Link
                  href={`${home}/notifications`}
                  className="relative grid size-11 place-items-center rounded-xl"
                  aria-label={unread ? `${t.notifications} (${unread})` : t.notifications}
                >
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true">
                    <path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z" strokeWidth="2" strokeLinejoin="round" />
                    <path d="M10 21h4" strokeWidth="2" strokeLinecap="round" />
                  </svg>
                  {unread > 0 && <span className="absolute end-2 top-2 size-2.5 rounded-full bg-danger" />}
                </Link>
              )}
              <Link
                href={`${home}/search`}
                aria-label={t.search}
                className="grid size-11 place-items-center rounded-xl"
              >
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true">
                  <circle cx="11" cy="11" r="7" strokeWidth="2" />
                  <path d="M16.5 16.5 21 21" strokeWidth="2" strokeLinecap="round" />
                </svg>
              </Link>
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
                <NavLink href={`${home}/events`}>{t.events}</NavLink>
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
