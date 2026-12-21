import type { ApplicationNotes, ApplicationsQueue } from "@relay/contracts";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm } from "../../../../../../components/action-form";
import { Person } from "../../../../../../components/people";
import { ago } from "../../../../../../components/posts";
import { apiGet } from "../../../../../../lib/api";
import { open, type PageProps } from "../../../../../../lib/page";

type Props = PageProps<{ id: string; application: string }>;

export async function generateMetadata(props: Props): Promise<Metadata> {
  return { title: (await open(props)).t.applicants, robots: { index: false } };
}

export default async function Applicant(props: Props) {
  const { t, locale, home, params } = await open(props);
  const queue = await apiGet<ApplicationsQueue>(`/v1/jobs/${encodeURIComponent(params.id)}/applications`);
  const a = queue?.items.find((item) => item.id === params.application);
  if (!queue || !a) notFound();
  const notes = await apiGet<ApplicationNotes>(`/v1/applications/${a.id}/notes`);
  return (
    <div className="flex flex-col gap-6">
      <section className="card flex flex-col gap-3">
        <h1 className="text-xl">
          <Person home={home} name={a.candidate.name} handle={a.candidate.handle} />
        </h1>
        <p className="text-sm text-muted">
          <Link href={`${home}/jobs/${queue.job.id}/applicants`} className="link">
            <bdi>{queue.job.title}</bdi>
          </Link>{" "}
          · <time dateTime={a.appliedAt}>{ago(a.appliedAt, locale)}</time>
        </p>
        {a.note && (
          <p dir="auto" className="break-words whitespace-pre-line">
            {a.note}
          </p>
        )}
        {a.samples.map((s) => (
          <p key={s.shareId}>
            <a href={`/api/v1/shared-samples/${s.shareId}/file`} className="link">
              <bdi>{s.title}</bdi> ({t.version} {s.version})
            </a>
          </p>
        ))}
        {!!a.samples.length && <p className="text-sm text-muted">{t.openLogged}</p>}
      </section>
      <section className="card flex flex-col gap-3">
        <h2 className="text-xl">{t.stage}</h2>
        <p>
          {t.stages[a.stage]} · {t.candidateSees}: {t.stages[a.releasedStage]}
        </p>
        {queue.canManage && (
          <ActionForm
            // A new stage starts the form afresh, so it shows the saved value.
            key={a.stage}
            t={t}
            action={t.save}
            method="PATCH"
            path={`/applications/${a.id}`}
            fields={[
              { name: "stage", label: t.stage, kind: "choice", options: t.stages, value: a.stage },
              { name: "release", label: t.releaseStage, kind: "check" },
            ]}
          />
        )}
      </section>
      <section className="card flex flex-col gap-3">
        <h2 className="text-xl">{t.privateNotes}</h2>
        <p className="text-sm text-muted">{t.privateNotesHint}</p>
        <ul className="divide-y divide-line">
          {notes?.items.map((n) => (
            <li key={n.id} className="py-3">
              <p dir="auto" className="break-words whitespace-pre-line">
                {n.body}
              </p>
              <p className="text-sm text-muted">
                <bdi>{n.author}</bdi> · <time dateTime={n.createdAt}>{ago(n.createdAt, locale)}</time>
              </p>
            </li>
          ))}
        </ul>
        <ActionForm
          t={t}
          action={t.addNote}
          method="POST"
          path={`/applications/${a.id}/notes`}
          fields={[{ name: "body", label: t.note, kind: "long", max: 5_000 }]}
        />
      </section>
    </div>
  );
}
