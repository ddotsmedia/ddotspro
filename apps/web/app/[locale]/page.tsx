import type { FeedPage } from "@relay/contracts";
import Link from "next/link";
import { Composer } from "../../components/forms";
import { PostList } from "../../components/posts";
import { apiGet, getMe } from "../../lib/api";
import { open, type PageProps } from "../../lib/page";

export default async function Home(props: PageProps) {
  const { t, locale, home, query } = await open(props);
  if (!(await getMe())) {
    return (
      <section className="py-6">
        <h1 className="text-3xl leading-tight sm:text-5xl">{t.tagline}</h1>
        <p className="mt-4 max-w-prose text-lg text-muted">{t.intro}</p>
        <Link href={`${home}/sign-up`} className="btn btn-primary mt-6">
          {t.signUp}
        </Link>
      </section>
    );
  }

  const all = query("tab") === "all";
  const cursor = query("cursor");
  const feed = await apiGet<FeedPage>(
    `/v1/feed?tab=${all ? "for_you" : "following"}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
  );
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
    <div className="flex flex-col gap-6">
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
  );
}
