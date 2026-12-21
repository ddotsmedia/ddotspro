import type { CommunityView, FeedPage } from "@relay/contracts";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import { ActionButton, Composer } from "../../../../components/forms";
import { PostList } from "../../../../components/posts";
import { apiGet, getMe } from "../../../../lib/api";
import { open, type PageProps } from "../../../../lib/page";

type Props = PageProps<{ slug: string }>;
const getCommunity = cache((slug: string) => apiGet<CommunityView>(`/v1/communities/${encodeURIComponent(slug)}`));

export async function generateMetadata(props: Props): Promise<Metadata> {
  const { params, locale, home } = await open(props);
  const c = await getCommunity(params.slug);
  if (!c) return {};
  return {
    title: locale === "ar" ? c.nameAr : c.name,
    description: locale === "ar" ? c.aboutAr : c.about,
    alternates: { canonical: `${home}/networks/${c.slug}` },
  };
}

export default async function Community(props: Props) {
  const { t, locale, home, params, query } = await open(props);
  const c = await getCommunity(params.slug);
  if (!c) notFound();
  const cursor = query("cursor");
  const [posts, me] = await Promise.all([
    apiGet<FeedPage>(`/v1/communities/${c.slug}/posts${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`),
    getMe(),
  ]);
  return (
    <div className="flex flex-col gap-6">
      <section className="card flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl">{locale === "ar" ? c.nameAr : c.name}</h1>
          <p>{locale === "ar" ? c.aboutAr : c.about}</p>
          <p className="text-sm text-muted">
            {t.memberCount}: {c.members}
          </p>
        </div>
        {me && (
          <ActionButton
            t={t}
            label={c.isMember ? t.leave : t.join}
            method={c.isMember ? "DELETE" : "PUT"}
            path={`/communities/${c.slug}/membership`}
            className={`btn ${c.isMember ? "" : "btn-primary"}`}
          />
        )}
      </section>
      {c.isMember ? <Composer t={t} community={c.slug} /> : <p className="text-muted">{t.joinToPost}</p>}
      <section className="flex flex-col gap-4">
        <h2 className="text-xl">{t.posts}</h2>
        <PostList t={t} locale={locale} page={posts} path={`${home}/networks/${c.slug}`} />
      </section>
    </div>
  );
}
