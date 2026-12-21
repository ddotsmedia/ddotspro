import type { Job, MyCompany } from "@relay/contracts";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";
import { ActionButton } from "../../../../components/forms";
import { JobFacts } from "../../../../components/jobs";
import { SaveButton } from "../../../../components/saves";
import { ApplyForm, ReportForm } from "../../../../components/work-forms";
import { apiGet, getMe } from "../../../../lib/api";
import { open, type PageProps } from "../../../../lib/page";

type Props = PageProps<{ id: string }>;
const getJob = cache((id: string) => apiGet<Job>(`/v1/jobs/${encodeURIComponent(id)}`));

export async function generateMetadata(props: Props): Promise<Metadata> {
  const { params, home } = await open(props);
  const job = await getJob(params.id);
  if (!job) return {};
  return {
    title: `${job.title}, ${job.company.name}`,
    description: job.description.slice(0, 160),
    alternates: { canonical: `${home}/jobs/${job.id}` },
    robots: { index: job.state === "open" },
  };
}

export default async function JobPage(props: Props) {
  const { t, locale, home, params } = await open(props);
  const job = await getJob(params.id);
  if (!job) notFound();
  const [me, mine] = await Promise.all([getMe(), apiGet<MyCompany[]>("/v1/me/companies")]);
  const role = mine?.find((c) => c.slug === job.company.slug);
  const isOpen = job.state === "open";
  return (
    <div className="flex flex-col gap-6">
      <article className="card">
        {!isOpen && <p className="tag mb-3 inline-block">{t.jobStates[job.state]}</p>}
        <h1 dir="auto" className="text-2xl break-words">
          {job.title}
        </h1>
        <JobFacts t={t} locale={locale} job={job} />
        <p dir="auto" className="mt-4 break-words whitespace-pre-line">
          {job.description}
        </p>
        {me && (
          <div className="mt-4">
            <SaveButton t={t} kind="job" id={job.id} />
          </div>
        )}
        {role?.canPostJobs && (isOpen || job.state === "in_review") && (
          <div className="mt-4">
            <ActionButton
              t={t}
              label={t.closeJob}
              method="POST"
              path={`/jobs/${job.id}/close`}
              question={t.confirmClose}
            />
          </div>
        )}
      </article>
      {role && (
        <Link href={`${home}/jobs/${job.id}/applicants`} className="btn self-start">
          {t.applicants}
        </Link>
      )}
      {isOpen && !role && me && <ApplyForm t={t} jobId={job.id} />}
      {isOpen && !me && (
        <Link href={`${home}/sign-in`} className="btn btn-primary self-start">
          {t.signInToApply}
        </Link>
      )}
      {me && !role && <ReportForm t={t} jobId={job.id} />}
    </div>
  );
}
