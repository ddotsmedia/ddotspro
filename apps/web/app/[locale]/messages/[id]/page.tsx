import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ActionButton } from "../../../../components/forms";
import { Person } from "../../../../components/people";
import { ago } from "../../../../components/posts";
import { LiveRefresh, WriteForm } from "../../../../components/write";
import { apiGet } from "../../../../lib/api";
import { getConversations, type MessagesPage } from "../../../../lib/conversations";
import { open, type PageProps } from "../../../../lib/page";

type Props = PageProps<{ id: string }>;

export async function generateMetadata(props: Props): Promise<Metadata> {
  return { title: (await open(props)).t.messages, robots: { index: false } };
}

export default async function ConversationPage(props: Props) {
  const { t, locale, home, params, query } = await open(props);
  const list = await getConversations();
  if (!list) redirect(`${home}/sign-in`);
  const c = list.items.find((item) => item.id === params.id);
  if (!c) notFound();
  const cursor = query("cursor");
  const page = await apiGet<MessagesPage>(
    `/v1/conversations/${c.id}/messages${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`,
  );
  const messages = [...(page?.items ?? [])].reverse();
  return (
    <section className="flex flex-col gap-4">
      <LiveRefresh />
      <h1 className="text-xl">
        <Person home={home} name={c.with.name} handle={c.with.handle} />
      </h1>
      {page?.nextCursor && (
        <Link href={`${home}/messages/${c.id}?cursor=${page.nextCursor}`} className="btn">
          {t.olderMessages}
        </Link>
      )}
      <ol className="flex flex-col gap-3" aria-live="polite">
        {messages.map((m) => {
          const isTheirs = m.senderId === c.with.userId;
          return (
            <li
              key={m.id}
              className={`max-w-[85%] rounded-2xl px-4 py-2 ${isTheirs ? "self-start bg-surface" : "self-end bg-brand-soft"}`}
            >
              <span className="sr-only">{isTheirs ? c.with.name : t.you}</span>
              <p dir="auto" className="break-words whitespace-pre-line">
                {m.body}
              </p>
              <time dateTime={m.createdAt} className="text-xs text-muted">
                {ago(m.createdAt, locale)}
              </time>
            </li>
          );
        })}
      </ol>
      {c.awaitingMe && (
        <div className="card">
          <p className="mb-3">{t.requestNote}</p>
          <div className="flex flex-wrap items-center gap-2">
            <ActionButton
              t={t}
              label={t.accept}
              method="POST"
              path={`/conversations/${c.id}/accept`}
              className="btn btn-primary"
            />
            <ActionButton
              t={t}
              label={t.decline}
              method="POST"
              path={`/conversations/${c.id}/decline`}
              after={`${home}/messages`}
            />
          </div>
        </div>
      )}
      {c.state === "requested" && !c.awaitingMe && <p className="text-muted">{t.waitingNote}</p>}
      {c.state === "declined" && <p className="card text-muted">{t.declinedNote}</p>}
      {c.state !== "declined" && !c.awaitingMe && (
        <WriteForm
          t={t}
          label={t.yourMessage}
          action={t.send}
          path="/messages"
          idField="clientId"
          extra={{ to: c.with.handle }}
        />
      )}
    </section>
  );
}
