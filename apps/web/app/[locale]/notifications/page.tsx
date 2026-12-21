import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ActionButton } from "../../../components/forms";
import { ago } from "../../../components/posts";
import { DigestForm } from "../../../components/write";
import { apiGet, getNotifications, type Notifications } from "../../../lib/api";
import { open, type PageProps } from "../../../lib/page";

export async function generateMetadata(props: PageProps): Promise<Metadata> {
  return { title: (await open(props)).t.notifications, robots: { index: false } };
}

/** The page where the member can act on it. */
function linkFor({ kind, subjectId, actor }: Notifications["items"][number]) {
  if (kind === "connection_request") return "/connections";
  if (kind === "connection_accepted" && actor) return `/in/${actor.handle}`;
  if (kind === "message_request" && subjectId) return `/messages/${subjectId}`;
  if ((kind === "reply" || kind === "answer_selected") && subjectId) return `/posts/${subjectId}`;
  if (kind === "moderation") return "/me/decisions";
  if (kind === "application_update") return "/me/applications";
  return null;
}

export default async function NotificationsPage(props: PageProps) {
  const { t, locale, home } = await open(props);
  const [list, settings] = await Promise.all([
    getNotifications(),
    apiGet<{ digest: string; unsubscribed: boolean }>("/v1/notifications/settings"),
  ]);
  if (!list || !settings) redirect(`${home}/sign-in`);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl">{t.notifications}</h1>
        {list.unread > 0 && (
          <div>
            <ActionButton t={t} label={t.markRead} method="POST" path="/notifications/read" body={{}} />
          </div>
        )}
      </div>
      {!list.items.length && <p className="card text-muted">{t.noNotifications}</p>}
      <ul className="flex flex-col gap-3">
        {list.items.map((n) => {
          const link = linkFor(n);
          const note = t.notes[n.kind] ?? n.kind;
          return (
            <li key={n.id} className={`card flex items-center gap-3 ${n.read ? "" : "border-brand"}`}>
              <p className="min-w-0 flex-1 break-words">
                {n.kind !== "moderation" && <bdi className="font-semibold">{n.actor?.name ?? t.someone}</bdi>}{" "}
                {link ? (
                  <Link href={`${home}${link}`} className="link">
                    {note}
                  </Link>
                ) : (
                  note
                )}{" "}
                <time dateTime={n.createdAt} className="text-sm text-muted">
                  {ago(n.createdAt, locale)}
                </time>
              </p>
              {!n.read && <span className="tag">{t.unread}</span>}
            </li>
          );
        })}
      </ul>
      <DigestForm t={t} digest={settings.unsubscribed ? "off" : settings.digest} />
    </div>
  );
}
