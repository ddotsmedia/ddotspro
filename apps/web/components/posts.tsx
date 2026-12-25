import type { FeedPage, PostView } from "@relay/contracts";
import Link from "next/link";
import type { Dictionary, Locale } from "../lib/i18n";
import { getMe } from "../lib/api";
import { ActionButton } from "./forms";
import { Report } from "./report";

const UNITS = [
  ["day", 86_400],
  ["hour", 3_600],
  ["minute", 60],
] as const;

export function ago(iso: string, locale: Locale) {
  const seconds = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  const format = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  for (const [unit, size] of UNITS) {
    if (seconds >= size) return format.format(-Math.floor(seconds / size), unit);
  }
  return format.format(0, "second");
}

export function Avatar({ name, large }: { name: string; large?: boolean }) {
  const initials = name
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => Array.from(part)[0])
    .join("");
  return (
    <span
      aria-hidden="true"
      className={`grid shrink-0 place-items-center rounded-full bg-brand-soft font-bold text-brand ${
        large ? "size-24 text-3xl max-sm:size-16 max-sm:text-xl" : "size-11 text-sm"
      }`}
    >
      {initials}
    </span>
  );
}

type Props = { t: Dictionary; locale: Locale };

export async function PostCard({ t, locale, post, full }: Props & { post: PostView; full?: boolean }) {
  const me = await getMe();
  const helpful = `${t.helpful} (${post.helpfulCount})`;
  const home = `/${locale}`;
  const url = `${home}/posts/${post.id}`;
  const Heading = full ? "h1" : "h3";
  return (
    <article className="card">
      <div className="flex items-center gap-3">
        <Avatar name={post.authorName} />
        <div className="min-w-0 flex-1">
          <Link href={`${home}/in/${post.authorHandle}`} className="font-semibold">
            <bdi>{post.authorName}</bdi>
          </Link>
          <p className="text-sm text-muted">
            {post.authorHeadline && (
              <>
                <bdi>{post.authorHeadline}</bdi> ·{" "}
              </>
            )}
            <Link href={url}>
              <time dateTime={post.createdAt}>{ago(post.createdAt, locale)}</time>
            </Link>
          </p>
        </div>
        {post.kind === "question" && <span className="tag">{t.question}</span>}
      </div>
      {(post.title || full) && (
        <Heading dir="auto" className={post.title ? "mt-3 text-lg break-words" : "sr-only"}>
          {full ? (post.title ?? t.post) : <Link href={url}>{post.title}</Link>}
        </Heading>
      )}
      <p dir="auto" className={`mt-1 break-words whitespace-pre-line ${full ? "" : "line-clamp-6"}`}>
        {post.body}
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-x-4 text-sm text-muted">
        {me ? (
          <ActionButton
            t={t}
            label={helpful}
            method={post.isHelpful ? "DELETE" : "PUT"}
            path={`/posts/${post.id}/helpful`}
            pressed={post.isHelpful}
            className={`min-h-11 font-semibold ${post.isHelpful ? "text-brand underline underline-offset-4" : ""}`}
          />
        ) : (
          <span>{helpful}</span>
        )}
        {!full && (
          <Link href={url} className="inline-flex min-h-11 items-center font-semibold">
            {t.replies} ({post.replyCount})
          </Link>
        )}
        {post.hasAnswer && <span className="tag">{t.answered}</span>}
        {post.community && (
          <Link href={`${home}/networks/${post.community.slug}`} className="link">
            {locale === "ar" ? post.community.nameAr : post.community.name}
          </Link>
        )}
        {post.audience !== "everyone" && <span>{post.audience === "members" ? t.membersOnly : t[post.audience]}</span>}
        {post.aiAssisted && <span>{t.aiLabel}</span>}
        {post.isMine && (
          <ActionButton
            t={t}
            label={t.deletePost}
            method="DELETE"
            path={`/posts/${post.id}`}
            question={t.confirmDelete}
            after={full ? home : undefined}
            className="min-h-11 font-semibold text-danger"
          />
        )}
      </div>
      {full && me && !post.isMine && <Report t={t} kind="post" id={post.id} />}
    </article>
  );
}

export function PostList({
  t,
  locale,
  page,
  path,
  empty,
}: Props & {
  page: FeedPage | null;
  /** Where the list lives, with any query it needs. */
  path: string;
  empty?: string;
}) {
  if (!page?.items.length) return <p className="card text-muted">{empty ?? t.noPosts}</p>;
  return (
    <div className="flex flex-col gap-4">
      {page.items.map((post) => (
        <PostCard key={post.id} t={t} locale={locale} post={post} />
      ))}
      {page.nextCursor && (
        <Link href={`${path}${path.includes("?") ? "&" : "?"}cursor=${page.nextCursor}`} className="btn">
          {t.older}
        </Link>
      )}
    </div>
  );
}
