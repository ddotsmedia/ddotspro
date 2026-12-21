import type { MyDecisions } from "@relay/contracts";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ActionForm } from "../../../../components/action-form";
import { ago } from "../../../../components/posts";
import { apiGet } from "../../../../lib/api";
import { open, type PageProps } from "../../../../lib/page";

export async function generateMetadata(props: PageProps): Promise<Metadata> {
  return { title: (await open(props)).t.decisions, robots: { index: false } };
}

export default async function Decisions(props: PageProps) {
  const { t, locale, home } = await open(props);
  const mine = await apiGet<MyDecisions>("/v1/me/decisions");
  if (!mine) redirect(`${home}/sign-in`);
  return (
    <section className="flex flex-col gap-4">
      <h1 className="text-2xl">{t.decisions}</h1>
      <p className="text-muted">
        {t.decisionsNote}{" "}
        <Link href={`${home}/me/age-check`} className="link">
          {t.ageCheck}
        </Link>
      </p>
      {!mine.items.length && <p className="card text-muted">{t.noDecisions}</p>}
      {mine.items.map((d) => (
        <article key={d.id} className="card flex flex-col gap-3">
          <h2 className="text-lg">
            {t.targets[d.targetKind]}: {t.actions[d.action]}
          </h2>
          <p dir="auto" className="line-clamp-4 border-s-2 border-line ps-3 break-words whitespace-pre-line text-muted">
            {d.text}
          </p>
          <p>
            {t.reason}: <bdi>{d.reason}</bdi>
          </p>
          <time dateTime={d.createdAt} className="text-sm text-muted">
            {ago(d.createdAt, locale)}
          </time>
          {d.appeal && <p className="font-semibold">{t.appeals[d.appeal]}</p>}
          {d.canAppeal && (
            <ActionForm
              t={t}
              action={t.sendAppeal}
              method="POST"
              path={`/moderation/actions/${d.id}/appeal`}
              fields={[{ name: "body", label: t.appealText, hint: t.appealHint, kind: "long", min: 10, max: 3_000 }]}
            />
          )}
        </article>
      ))}
    </section>
  );
}
