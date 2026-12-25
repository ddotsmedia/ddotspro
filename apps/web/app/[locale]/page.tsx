import type { CommunityView, EventView, FeedPage, JobList } from "@relay/contracts";
import Link from "next/link";
import { Composer } from "../../components/forms";
import { EventCard, when } from "../../components/events";
import { JobCards } from "../../components/jobs";
import { Suggestions } from "../../components/suggestions";
import { PostList } from "../../components/posts";
import { apiGet, getMe } from "../../lib/api";
import { open, type PageProps } from "../../lib/page";

export default async function Home(props: PageProps) {
  const { t, locale, home, query } = await open(props);
  if (!(await getMe())) {
    const [networks, jobs, events] = await Promise.all([
      apiGet<CommunityView[]>("/v1/communities"),
      apiGet<JobList>("/v1/jobs?limit=3"),
      apiGet<EventView[]>("/v1/events"),
    ]);
    return (
      <div className="wide flex flex-col gap-12 py-6 sm:py-12">
        <section>
          <h1 className="max-w-3xl text-4xl leading-tight text-balance sm:text-5xl">{t.tagline}</h1>
          <p className="mt-4 max-w-prose text-lg text-muted">{t.intro}</p>
          <div className="mt-6 flex flex-wrap gap-3">
            <Link href={`${home}/sign-up`} className="btn btn-primary">
              {t.signUp}
            </Link>
            <Link href={`${home}/jobs`} className="btn">
              {t.seeJobs}
            </Link>
          </div>
        </section>
        {!!networks?.length && (
          <section>
            <h2 className="text-2xl">{t.findProfession}</h2>
            <ul className="mt-4 flex flex-wrap gap-2">
              {networks.map((c) => (
                <li key={c.slug}>
                  <Link href={`${home}/networks/${c.slug}`} className="btn border-line bg-surface hover:border-brand">
                    {locale === "ar" ? c.nameAr : c.name}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}
        <div className="grid items-start gap-8 lg:grid-cols-2">
          {!!jobs?.items.length && (
            <section className="flex flex-col gap-4">
              <h2 className="text-2xl">{t.latestJobs}</h2>
              <JobCards t={t} locale={locale} jobs={jobs.items} />
            </section>
          )}
          {!!events?.length && (
            <section>
              <h2 className="text-2xl">{t.upcomingTitle}</h2>
              <ul className="mt-4 flex flex-col gap-4">
                {events.slice(0, 3).map((e) => (
                  <EventCard key={e.id} t={t} locale={locale} home={home} e={e} />
                ))}
              </ul>
            </section>
          )}
        </div>
      </div>
    );
  }

  const all = query("tab") === "all";
  const cursor = query("cursor");
  const [feed, jobs, events] = await Promise.all([
    apiGet<FeedPage>(
      `/v1/feed?tab=${all ? "for_you" : "following"}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
    ),
    apiGet<JobList>("/v1/jobs?limit=3"),
    apiGet<EventView[]>("/v1/events"),
  ]);
  const side = [
    { title: t.latestJobs, path: "/jobs", items: jobs?.items.map((j) => ({ id: j.id, title: j.title, note: `${j.company.name} · ${j.location}` })) },
    { title: t.upcomingTitle, path: "/events", items: events?.slice(0, 3).map((e) => ({ id: e.id, title: e.title, note: when(locale, e.startsAt) })) },
  ];
  const tab = (href: string, label: string, current: boolean) => (
    <Link
      href={href}
      aria-current={current ? "page" : undefined}
      className={`btn rounded-full ${current ? "btn-primary" : ""}`}
    >
      {label}
    </Link>
  );

  return (
    <div className="wide grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_19rem]">
      <div className="flex min-w-0 flex-col gap-6">
        <Composer t={t} />
        <section className="flex flex-col gap-4">
          <h1 className="text-xl">{t.feed}</h1>
          <nav aria-label={t.feed} className="flex flex-wrap gap-2">
            {tab(home, t.following, !all)}
            {tab(`${home}?tab=all`, t.everyonePosts, all)}
          </nav>
          <p className="text-sm text-muted">{all ? t.everyoneNote : t.followingNote}</p>
          <PostList
            t={t}
            locale={locale}
            page={feed}
            path={all ? `${home}?tab=all` : home}
            empty={all ? t.noPosts : t.followingEmpty}
          />
        </section>
      </div>
      <aside className="flex min-w-0 flex-col gap-6" aria-label={t.discover}>
        <Suggestions t={t} home={home} />
        {side.map(
          ({ title, path, items }) =>
            !!items?.length && (
              <section key={path} className="card">
                <h2 className="text-lg">
                  <Link href={`${home}${path}`}>{title}</Link>
                </h2>
                <ul className="mt-2 divide-y divide-line">
                  {items.map((i) => (
                    <li key={i.id} className="py-3">
                      <Link href={`${home}${path}/${i.id}`} className="font-semibold break-words">
                        <bdi>{i.title}</bdi>
                      </Link>
                      <p className="text-sm break-words text-muted">
                        <bdi>{i.note}</bdi>
                      </p>
                    </li>
                  ))}
                </ul>
              </section>
            ),
        )}
      </aside>
    </div>
  );
}
