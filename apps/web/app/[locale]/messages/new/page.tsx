import type { PublicProfile } from "@relay/contracts";
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { WriteForm } from "../../../../components/write";
import { apiGet } from "../../../../lib/api";
import { getConversations } from "../../../../lib/conversations";
import { open, type PageProps } from "../../../../lib/page";

export async function generateMetadata(props: PageProps): Promise<Metadata> {
  return { title: (await open(props)).t.newMessage, robots: { index: false } };
}

export default async function NewMessage(props: PageProps) {
  const { t, home, query } = await open(props);
  const [list, to] = await Promise.all([
    getConversations(),
    apiGet<PublicProfile>(`/v1/profiles/${encodeURIComponent(query("to") ?? "-")}`),
  ]);
  if (!list) redirect(`${home}/sign-in`);
  if (!to || to.isMe) notFound();
  const existing = list.items.find((c) => c.with.handle === to.handle);
  if (existing) redirect(`${home}/messages/${existing.id}`);
  return (
    <section className="flex flex-col gap-4">
      <h1 className="text-2xl">
        {t.messageTo} <bdi>{to.displayName}</bdi>
      </h1>
      <p className="text-muted">{t.firstMessageNote}</p>
      <WriteForm
        t={t}
        label={t.yourMessage}
        action={t.send}
        path="/messages"
        idField="clientId"
        extra={{ to: to.handle }}
        after={`${home}/messages`}
      />
    </section>
  );
}
