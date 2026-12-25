import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import "../globals.css";
import { AccountMenu } from "../../components/account-menu";
import { Avatar } from "../../components/posts";
import { LanguageLink, NavLink, SignOut, ThemeToggle } from "../../components/shell";
import { getMe, getNotifications } from "../../lib/api";
import { dirOf, getDictionary, isLocale } from "../../lib/i18n";

const ICONS = {
  home: <path d="M4 11 12 4l8 7v9h-5v-6H9v6H4z" />,
  networks: <path d="M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 6.5M18 14.5a6.5 6.5 0 0 1 3.5 5.5" />,
  jobs: <path d="M4 8h16v11H4zM9 8V5h6v3M4 13h16" />,
  events: <path d="M4 6h16v14H4zM4 10.5h16M8.5 3.5V7M15.5 3.5V7" />,
  messages: <path d="M4 5h16v11h-8l-4.5 4v-4H4z" />,
  me: <path d="M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4.5 20.5a7.5 7.5 0 0 1 15 0" />,
};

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
  const account = me && [
    [`/in/${me.profile.handle}`, t.viewProfile],
    ["/connections", t.myConnections],
    ["/events", t.events],
    ["/saved", t.savedItems],
    ["/me/applications", t.myApplications],
    ["/me/work-samples", t.workSamples],
    ["/me/companies", t.myCompanies],
    ...(me.isModerator ? [["/moderation", t.moderation]] : []),
    ["/me/settings", t.settings],
  ];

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
          <div className="mx-auto flex max-w-5xl items-center gap-x-2 px-4 sm:gap-x-5">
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
              <span className="font-display text-xl font-bold tracking-tight max-[380px]:sr-only">Relay</span>
            </Link>
            <div className="order-last ms-auto flex items-center sm:gap-1">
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
              {me ? (
                <AccountMenu label={t.yourAccount} face={<Avatar name={me.profile.displayName} />}>
                  <p className="border-b border-line px-3 pt-1 pb-2 text-sm break-words">
                    <bdi className="font-semibold">{me.profile.displayName}</bdi>
                  </p>
                  <ul className="py-1">
                    {account?.map(([path, label]) => (
                      <li key={path}>
                        <Link href={`${home}${path}`} className="menu-item">
                          {label}
                        </Link>
                      </li>
                    ))}
                  </ul>
                  <div className="border-t border-line pt-1">
                    <ThemeToggle label={t.theme} inMenu />
                    <SignOut label={t.signOut} home={home} />
                  </div>
                </AccountMenu>
              ) : (
                <>
                  <ThemeToggle label={t.theme} />
                  <Link href={`${home}/sign-in`} className="btn shrink-0">
                    {t.signIn}
                  </Link>
                </>
              )}
            </div>
            <nav
              aria-label={t.mainNav}
              className="flex max-lg:fixed max-lg:inset-x-0 max-lg:bottom-0 max-lg:z-10 max-lg:border-t max-lg:border-line max-lg:bg-surface max-lg:px-1 max-lg:pb-[env(safe-area-inset-bottom)]"
            >
              <NavLink href={home} icon={ICONS.home}>
                {t.home}
              </NavLink>
              <NavLink href={`${home}/networks`} icon={ICONS.networks}>
                {t.networks}
              </NavLink>
              <NavLink href={`${home}/jobs`} icon={ICONS.jobs}>
                {t.jobs}
              </NavLink>
              {/* Six tabs do not fit a phone, so members find events in their account menu there. */}
              <div className={me ? "max-lg:hidden" : "contents"}>
                <NavLink href={`${home}/events`} icon={ICONS.events}>
                  {t.events}
                </NavLink>
              </div>
              {me && (
                <>
                  <NavLink href={`${home}/messages`} icon={ICONS.messages}>
                    {t.messages}
                  </NavLink>
                  <NavLink href={`${home}/in/${me.profile.handle}`} icon={ICONS.me}>
                    {t.me}
                  </NavLink>
                </>
              )}
            </nav>
          </div>
        </header>
        <main id="content" tabIndex={-1} className="page mx-auto max-w-5xl px-4 py-6 outline-none max-lg:pb-24">
          {children}
        </main>
      </body>
    </html>
  );
}
