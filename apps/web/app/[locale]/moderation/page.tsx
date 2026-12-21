import type { AppealQueue, AuditLog, ReportQueue, StaffReviews } from "@relay/contracts";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { ActionForm } from "../../../components/action-form";
import { ago } from "../../../components/posts";
import { apiGet } from "../../../lib/api";
import { open, type PageProps } from "../../../lib/page";

export async function generateMetadata(props: PageProps): Promise<Metadata> {
  return { title: (await open(props)).t.moderation, robots: { index: false } };
}

const Content = ({ text }: { text: string }) => (
  <p dir="auto" className="border-s-2 border-line ps-3 break-words whitespace-pre-line">
    {text}
  </p>
);

export default async function Moderation(props: PageProps) {
  const { t, locale, home } = await open(props);
  const [queue, appeals, reviews, audit] = await Promise.all([
    apiGet<ReportQueue>("/v1/moderation/queue"),
    apiGet<AppealQueue>("/v1/moderation/appeals"),
    apiGet<StaffReviews>("/v1/moderation/reviews"),
    apiGet<AuditLog>("/v1/moderation/audit"),
  ]);
  if (!queue || !appeals || !audit) notFound();

  const reason = { name: "reason", label: t.reason, hint: t.reasonHint, min: 3, max: 1_000 };
  const section = (title: string, items: ReactNode[]) => (
    <section className="flex flex-col gap-3">
      <h2 className="text-xl">
        {title} ({items.length})
      </h2>
      {items.length ? items : <p className="card text-muted">{t.nothingWaiting}</p>}
    </section>
  );
  const review = (targetKind: "job" | "company", targetId: string) => (
    <ActionForm
      t={t}
      action={t.decide}
      method="POST"
      path="/moderation/reviews"
      body={{ targetKind, targetId }}
      fields={[
        { name: "approve", label: t.decision, kind: "yes-no", options: { yes: t.approve, no: t.reject } },
        reason,
      ]}
    />
  );

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl">{t.moderation}</h1>
      {section(
        t.reports,
        queue.items.map((r) => (
          <article key={`${r.targetKind}-${r.targetId}`} className="card flex flex-col gap-3">
            <h3>
              {t.targets[r.targetKind]} · {t.reports}: {r.reports}
            </h3>
            <p className="text-sm text-muted">
              {r.reasons.map((x) => t.contentReasons[x]).join(" · ")} ·{" "}
              <time dateTime={r.firstReportedAt}>{ago(r.firstReportedAt, locale)}</time>
            </p>
            <Content text={r.text} />
            {r.url && (
              <Link href={`${home}${r.url}`} className="link">
                {t.openPage}
              </Link>
            )}
            <ActionForm
              t={t}
              action={t.decide}
              method="POST"
              path="/moderation/decisions"
              body={{ targetKind: r.targetKind, targetId: r.targetId }}
              fields={[
                {
                  name: "action",
                  label: t.decision,
                  kind: "choice",
                  options: { dismiss: t.keepIt, remove: t.takeDown },
                },
                reason,
              ]}
            />
          </article>
        )),
      )}
      {section(
        t.appealsWaiting,
        appeals.items.map((a) => (
          <article key={a.id} className="card flex flex-col gap-3">
            <h3>{t.targets[a.targetKind]}</h3>
            <Content text={a.text} />
            <p>
              {t.reason}: <bdi>{a.originalReason}</bdi>
            </p>
            <p dir="auto" className="break-words whitespace-pre-line">
              {t.appealText}: {a.body}
            </p>
            <ActionForm
              t={t}
              action={t.decide}
              method="POST"
              path={`/moderation/appeals/${a.id}/decide`}
              fields={[
                {
                  name: "outcome",
                  label: t.decision,
                  kind: "choice",
                  options: { upheld: t.uphold, overturned: t.overturn },
                },
                reason,
              ]}
            />
          </article>
        )),
      )}
      {reviews && (
        <>
          {section(
            t.jobsWaiting,
            reviews.jobs.map((j) => (
              <article key={j.id} className="card flex flex-col gap-3">
                <h3 dir="auto" className="break-words">
                  {j.title}, {j.company}
                </h3>
                <Content text={j.description} />
                {review("job", j.id)}
              </article>
            )),
          )}
          {section(
            t.companiesWaiting,
            reviews.companies.map((c) => (
              <article key={c.id} className="card flex flex-col gap-3">
                <h3>
                  <Link href={`${home}/company/${c.slug}`} className="link">
                    <bdi>{c.name}</bdi>
                  </Link>
                </h3>
                <p>
                  {t.verifyDomain}: <bdi>{c.domain}</bdi>
                </p>
                {review("company", c.id)}
              </article>
            )),
          )}
          {section(
            t.ageAppeals,
            reviews.ageAppeals.map((a) => (
              <article key={a.id} className="card flex flex-col gap-3">
                <h3>
                  <bdi>{a.name}</bdi>
                </h3>
                <Content text={a.text} />
                <ActionForm
                  t={t}
                  action={t.decide}
                  method="POST"
                  path={`/age-check/${a.id}/appeal-decision`}
                  fields={[
                    {
                      name: "outcome",
                      label: t.decision,
                      kind: "choice",
                      options: { approved: t.approve, rejected: t.reject },
                    },
                  ]}
                />
              </article>
            )),
          )}
        </>
      )}
      <details className="card">
        <summary className="cursor-pointer font-semibold">{t.audit}</summary>
        <ul className="mt-3 divide-y divide-line">
          {audit.items.map((a) => (
            <li key={a.id} className="py-2 text-sm break-words">
              {t.targets[a.targetKind]}: {t.actions[a.action]} · <bdi>{a.reason}</bdi> ·{" "}
              <time dateTime={a.createdAt}>{ago(a.createdAt, locale)}</time>
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}
