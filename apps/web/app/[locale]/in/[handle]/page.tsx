import type { FeedPage, PublicProfile } from "@relay/contracts";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PersonActions } from "../../../../components/people";
import { Avatar, PostList } from "../../../../components/posts";
import { Skills } from "../../../../components/skills";
import { apiGet, getMe } from "../../../../lib/api";
import { open, type PageProps } from "../../../../lib/page";

type Props = PageProps<{ handle: string }>;

export async function generateMetadata(props: Props): Promise<Metadata> {
  const { params, home } = await open(props);
  const handle = encodeURIComponent(params.handle);
  // Always the guest's view, so a page title never carries a hidden field.
  const profile = await apiGet<PublicProfile>(`/v1/profiles/${handle}?as=guest`);
  if (!profile) return {};
  return {
    title: profile.displayName,
    description: profile.headline,
    alternates: {
      canonical: `${home}/in/${handle}`,
      languages: { en: `/en/in/${handle}`, ar: `/ar/in/${handle}` },
    },
  };
}

export default async function Profile(props: Props) {
  const { t, locale, home, params, query } = await open(props);
  const handle = encodeURIComponent(params.handle);
  const cursor = query("cursor");
  const asGuest = query("as") === "guest";
  const guest = asGuest ? "&as=guest" : "";
  const [profile, posts, me] = await Promise.all([
    apiGet<PublicProfile>(`/v1/profiles/${handle}${asGuest ? "?as=guest" : ""}`),
    apiGet<FeedPage>(
      `/v1/profiles/${handle}/posts?limit=20${guest}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
    ),
    getMe(),
  ]);
  if (!profile) notFound();
  const path = `${home}/in/${handle}`;

  return (
    <div className="flex flex-col gap-6">
      {asGuest && (
        <p className="card flex flex-wrap items-center justify-between gap-2">
          {t.guestView}
          <Link href={path} className="link">
            {t.backToMine}
          </Link>
        </p>
      )}
      <section className="card flex flex-wrap items-center gap-5">
        <Avatar name={profile.displayName} large />
        <div className="min-w-0 flex-1 basis-60">
          <h1 className="text-3xl">
            <bdi>{profile.displayName}</bdi>
          </h1>
          {profile.headline && <p dir="auto">{profile.headline}</p>}
          {profile.location && (
            <p className="text-sm text-muted">
              <bdi>{profile.location}</bdi>
            </p>
          )}
          {profile.openToWork && <span className="tag mt-2 inline-block">{t.openToWork}</span>}
        </div>
        {profile.isMe && (
          <div className="flex flex-wrap gap-2">
            <Link href={`${path}?as=guest`} className="btn">
              {t.viewAsGuest}
            </Link>
            <Link href={`${home}/me/edit`} className="btn btn-primary">
              {t.editProfile}
            </Link>
            <Link href={`${home}/saved`} className="btn">
              {t.savedItems}
            </Link>
            <Link href={`${home}/me/applications`} className="btn">
              {t.myApplications}
            </Link>
            <Link href={`${home}/me/work-samples`} className="btn">
              {t.workSamples}
            </Link>
            <Link href={`${home}/me/companies`} className="btn">
              {t.myCompanies}
            </Link>
            {me?.isModerator && (
              <Link href={`${home}/moderation`} className="btn">
                {t.moderation}
              </Link>
            )}
          </div>
        )}
        {me && !asGuest && !profile.isMe && <PersonActions t={t} home={home} profile={profile} />}
      </section>
      {profile.about && (
        <section className="card">
          <h2 className="mb-2 text-xl">{t.about}</h2>
          <p dir="auto" className="break-words whitespace-pre-line">
            {profile.about}
          </p>
        </section>
      )}
      {!asGuest && <Skills t={t} handle={handle} isMe={profile.isMe} signedIn={Boolean(me)} />}
      <section className="flex flex-col gap-4">
        <h2 className="text-xl">{t.posts}</h2>
        <PostList t={t} locale={locale} page={posts} path={asGuest ? `${path}?as=guest` : path} />
      </section>
    </div>
  );
}
