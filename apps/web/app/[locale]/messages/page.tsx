import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ago, Avatar } from "../../../components/posts";
import { LiveRefresh } from "../../../components/write";
import { getConversations } from "../../../lib/conversations";
import { open, type PageProps } from "../../../lib/page";

export async function generateMetadata(props: PageProps): Promise<Metadata> {
  return { title: (await open(props)).t.messages, robots: { index: false } };
}

export default async function Messages(props: PageProps) {
  const { t, locale, home } = await open(props);
  const list = await getConversations();
  if (!list) redirect(`${home}/sign-in`);
  return (
    <section className="flex flex-col gap-4">
      <LiveRefresh />
      <h1 className="text-2xl">{t.messages}</h1>
      {!list.items.length && <p className="card text-muted">{t.noConversations}</p>}
      <ul className="flex flex-col gap-3">
        {list.items.map((c) => (
          <li key={c.id}>
            <Link href={`${home}/messages/${c.id}`} className="card flex items-center gap-3">
              <Avatar name={c.with.name} />
              <span className="min-w-0 flex-1">
                <bdi className="block font-semibold break-words">{c.with.name}</bdi>
                <time dateTime={c.lastMessageAt} className="text-sm text-muted">
                  {ago(c.lastMessageAt, locale)}
                </time>
              </span>
              {c.state === "requested" && <span className="tag">{c.awaitingMe ? t.wantsToTalk : t.waiting}</span>}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
