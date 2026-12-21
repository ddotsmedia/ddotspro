import type { PostView, RepliesPage } from "@relay/contracts";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";
import { ActionButton } from "../../../../components/forms";
import { ago, Avatar, PostCard } from "../../../../components/posts";
import { Report } from "../../../../components/report";
import { SaveButton } from "../../../../components/saves";
import { WriteForm } from "../../../../components/write";
import { apiGet, getMe } from "../../../../lib/api";
import { open, type PageProps } from "../../../../lib/page";

type Props = PageProps<{ id: string }>;
const getPost = cache((id: string) => apiGet<PostView>(`/v1/posts/${encodeURIComponent(id)}`));

export async function generateMetadata(props: Props): Promise<Metadata> {
  const { params, home } = await open(props);
  const post = await getPost(params.id);
  if (!post) return {};
  return {
    title: post.title ?? post.authorName,
    description: post.body.slice(0, 160),
    alternates: { canonical: `${home}/posts/${post.id}` },
    robots: { index: post.audience === "everyone" },
  };
}

export default async function Post(props: Props) {
  const { t, locale, home, params, query } = await open(props);
  const post = await getPost(params.id);
  if (!post) notFound();
  const cursor = query("cursor");
  const [replies, me] = await Promise.all([
    apiGet<RepliesPage>(`/v1/posts/${post.id}/replies${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`),
    getMe(),
  ]);
  const canSelect = post.isMine && post.kind === "question";
  return (
    <div className="flex flex-col gap-6">
      <PostCard t={t} locale={locale} post={post} full />
      {me && (
        <div className="flex gap-2">
          <SaveButton t={t} kind="post" id={post.id} />
        </div>
      )}
      <section className="flex flex-col gap-4">
        <h2 className="text-xl">
          {t.replies} ({post.replyCount})
        </h2>
        {!replies?.items.length && <p className="text-muted">{t.noReplies}</p>}
        {replies?.items.map((r) => (
          <article key={r.id} className={`card ${r.isSelected ? "border-brand" : ""}`}>
            {r.isSelected && (
              <p className="mb-3 text-sm text-muted">
                <span className="tag">{t.selected}</span> {t.selectedNote}
              </p>
            )}
            <div className="flex items-center gap-3">
              <Avatar name={r.authorName} />
              <div className="min-w-0">
                <Link href={`${home}/in/${r.authorHandle}`} className="font-semibold">
                  <bdi>{r.authorName}</bdi>
                </Link>
                <p className="text-sm text-muted">
                  {r.authorHeadline && (
                    <>
                      <bdi>{r.authorHeadline}</bdi> ·{" "}
                    </>
                  )}
                  <time dateTime={r.createdAt}>{ago(r.createdAt, locale)}</time>
                </p>
              </div>
            </div>
            <p dir="auto" className="mt-3 break-words whitespace-pre-line">
              {r.body}
            </p>
            <div className="flex flex-wrap gap-x-4 text-sm">
              {canSelect && !r.isMine && (
                <ActionButton
                  t={t}
                  label={r.isSelected ? t.unselect : t.select}
                  method="PUT"
                  path={`/posts/${post.id}/answer`}
                  body={{ replyId: r.isSelected ? null : r.id }}
                  className="min-h-11 font-semibold text-brand"
                />
              )}
              {r.isMine && (
                <ActionButton
                  t={t}
                  label={t.deletePost}
                  method="DELETE"
                  path={`/replies/${r.id}`}
                  question={t.confirmDeleteReply}
                  className="min-h-11 font-semibold text-danger"
                />
              )}
            </div>
            {me && !r.isMine && <Report t={t} kind="reply" id={r.id} />}
          </article>
        ))}
        {replies?.nextCursor && (
          <Link href={`${home}/posts/${post.id}?cursor=${replies.nextCursor}`} className="btn">
            {t.moreReplies}
          </Link>
        )}
        {me ? (
          <WriteForm t={t} label={t.replyLabel} action={t.reply} path={`/posts/${post.id}/replies`} idField="id" />
        ) : (
          <Link href={`${home}/sign-in`} className="btn self-start">
            {t.signInToReply}
          </Link>
        )}
      </section>
    </div>
  );
}
