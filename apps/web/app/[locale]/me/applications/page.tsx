import type { MyApplications } from "@relay/contracts";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ago } from "../../../../components/posts";
import { apiGet } from "../../../../lib/api";
import { open, type PageProps } from "../../../../lib/page";

export async function generateMetadata(props: PageProps): Promise<Metadata> {
  return { title: (await open(props)).t.myApplications, robots: { index: false } };
}

export default async function Applications(props: PageProps) {
  const { t, locale, home } = await open(props);
  const mine = await apiGet<MyApplications>("/v1/me/applications");
  if (!mine) redirect(`${home}/sign-in`);
  return (
    <section className="flex flex-col gap-4">
      <h1 className="text-2xl">{t.myApplications}</h1>
      {!mine.items.length && <p className="card text-muted">{t.noApplications}</p>}
      {mine.items.map((a) => (
        <article key={a.id} className="card flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 dir="auto" className="text-lg break-words">
              <Link href={`${home}/jobs/${a.job.id}`}>{a.job.title}</Link>
            </h2>
            <p className="text-sm text-muted">
              <bdi>{a.job.company}</bdi> · <time dateTime={a.appliedAt}>{ago(a.appliedAt, locale)}</time>
            </p>
          </div>
          <span className="tag">{t.stages[a.stage]}</span>
        </article>
      ))}
    </section>
  );
}
