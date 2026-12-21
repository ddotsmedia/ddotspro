import type { ApplicationsQueue, ReviewerList } from "@relay/contracts";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionButton } from "../../../../../components/forms";
import { ago } from "../../../../../components/posts";
import { apiGet } from "../../../../../lib/api";
import { open, type PageProps } from "../../../../../lib/page";

type Props = PageProps<{ id: string }>;

export async function generateMetadata(props: Props): Promise<Metadata> {
  return { title: (await open(props)).t.applicants, robots: { index: false } };
}

export default async function Applicants(props: Props) {
  const { t, locale, home, params } = await open(props);
  const id = encodeURIComponent(params.id);
  const [queue, reviewers] = await Promise.all([
    apiGet<ApplicationsQueue>(`/v1/jobs/${id}/applications`),
    apiGet<ReviewerList>(`/v1/jobs/${id}/reviewers`),
  ]);
  if (!queue) notFound();
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl">{t.applicants}</h1>
        <Link href={`${home}/jobs/${queue.job.id}`} className="link">
          <bdi>{queue.job.title}</bdi>
        </Link>
      </div>
      <section className="flex flex-col gap-3">
        {!queue.items.length && <p className="card text-muted">{t.noApplicants}</p>}
        {queue.items.map((a) => (
          <article key={a.id} className="card flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-lg break-words">
                <Link href={`${home}/jobs/${queue.job.id}/applicants/${a.id}`}>
                  <bdi>{a.candidate.name}</bdi>
                </Link>
              </h2>
              <time dateTime={a.appliedAt} className="text-sm text-muted">
                {ago(a.appliedAt, locale)}
              </time>
            </div>
            <span className="tag">{t.stages[a.stage]}</span>
          </article>
        ))}
      </section>
      {reviewers && (
        <section className="card">
          <h2 className="text-xl">{t.reviewers}</h2>
          <p className="text-sm text-muted">{t.reviewersNote}</p>
          <ul className="divide-y divide-line">
            {reviewers.items.map((r) => (
              <li key={r.userId} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <span>
                  <bdi className="font-semibold">{r.name}</bdi> · {t.roles[r.role]}
                </span>
                <div>
                  <ActionButton
                    t={t}
                    label={r.isReviewer ? t.removeReviewer : t.makeReviewer}
                    method={r.isReviewer ? "DELETE" : "PUT"}
                    path={`/jobs/${queue.job.id}/reviewers/${r.userId}`}
                  />
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
