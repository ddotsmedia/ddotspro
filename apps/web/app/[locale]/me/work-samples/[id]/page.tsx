import type { MyApplications, SampleLog, WorkSamples } from "@relay/contracts";
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { ActionForm, UploadForm } from "../../../../../components/action-form";
import { ActionButton } from "../../../../../components/forms";
import { ago } from "../../../../../components/posts";
import { apiGet } from "../../../../../lib/api";
import { open, type PageProps } from "../../../../../lib/page";

type Props = PageProps<{ id: string }>;

export async function generateMetadata(props: Props): Promise<Metadata> {
  return { title: (await open(props)).t.workSamples, robots: { index: false } };
}

export default async function Sample(props: Props) {
  const { t, locale, home, params } = await open(props);
  const mine = await apiGet<WorkSamples>("/v1/work-samples");
  if (!mine) redirect(`${home}/sign-in`);
  const sample = mine.items.find((s) => s.id === params.id);
  if (!sample) notFound();
  const [log, applications] = await Promise.all([
    apiGet<SampleLog>(`/v1/work-samples/${sample.id}/log`),
    apiGet<MyApplications>("/v1/me/applications"),
  ]);
  const jobs = Object.fromEntries(applications?.items.map((a) => [a.job.id, `${a.job.title}, ${a.job.company}`]) ?? []);
  const day = new Intl.DateTimeFormat(locale, { dateStyle: "medium" });
  return (
    <div className="flex flex-col gap-6">
      <h1 dir="auto" className="text-2xl break-words">
        {sample.title}
      </h1>
      <section className="card">
        <h2 className="mb-3 text-xl">{t.addVersion}</h2>
        <UploadForm t={t} sampleId={sample.id} />
      </section>
      {sample.versions.map((v) => (
        <section key={v.id} className="card flex flex-col gap-3">
          <h2 className="text-lg">
            {t.version} {v.version}
          </h2>
          {v.description && (
            <p dir="auto" className="break-words">
              {v.description}
            </p>
          )}
          <p className="text-sm text-muted">
            <time dateTime={v.createdAt}>{ago(v.createdAt, locale)}</time> ·{" "}
            <a href={`/api/v1/work-samples/versions/${v.id}/file`} className="link">
              {t.download}
            </a>
          </p>
          <details>
            <summary className="cursor-pointer font-semibold">{t.share}</summary>
            <div className="mt-3">
              {Object.keys(jobs).length ? (
                <ActionForm
                  t={t}
                  action={t.share}
                  method="POST"
                  path={`/work-samples/versions/${v.id}/shares`}
                  done={t.shared}
                  fields={[
                    { name: "jobId", label: t.shareWith, hint: t.shareHint, kind: "choice", options: jobs },
                    { name: "days", label: t.shareDays, kind: "number", min: 1, max: 90, value: "30" },
                  ]}
                />
              ) : (
                <p className="text-muted">{t.shareNoJobs}</p>
              )}
            </div>
          </details>
        </section>
      ))}
      {!!log?.shares.length && (
        <section className="card">
          <h2 className="text-xl">{t.shareLog}</h2>
          <ul className="divide-y divide-line">
            {log.shares.map((s) => (
              <li key={s.id} className="flex flex-col gap-1 py-3">
                <p className="break-words">
                  <bdi className="font-semibold">{s.job}</bdi> · {t.version} {s.version}
                </p>
                <p className="text-sm text-muted">
                  {t.shareStates[s.state]} · {t.until} {day.format(new Date(s.expiresAt))}
                </p>
                {s.opens.length ? (
                  <ul className="text-sm">
                    {s.opens.map((o) => (
                      <li key={o.at}>
                        {t.openedBy} <bdi>{o.by}</bdi>, <time dateTime={o.at}>{ago(o.at, locale)}</time>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm">{t.notOpened}</p>
                )}
                {s.state === "live" && (
                  <div>
                    <ActionButton
                      t={t}
                      label={t.revoke}
                      method="DELETE"
                      path={`/work-samples/shares/${s.id}`}
                      className="min-h-11 font-semibold text-danger"
                    />
                  </div>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
