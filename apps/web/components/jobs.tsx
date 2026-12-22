import type { Job } from "@relay/contracts";
import Link from "next/link";
import type { Dictionary, Locale } from "../lib/i18n";
import { ago } from "./posts";

export function JobFacts({ t, locale, job }: { t: Dictionary; locale: Locale; job: Job }) {
  const { min, max, currency, period } = job.pay;
  const pay = new Intl.NumberFormat(locale, { style: "currency", currency, maximumFractionDigits: 0 });
  return (
    <>
      <p className="text-sm">
        <Link href={`/${locale}/company/${job.company.slug}`} className="link">
          <bdi>{job.company.name}</bdi>
        </Link>{" "}
        <span className="text-muted">{job.company.verified ? t.verified : t.notVerified}</span>
      </p>
      <p className="mt-2 font-semibold">
        <bdi>{min === max ? pay.format(min) : pay.formatRange(min, max)}</bdi> {t.payPeriods[period]}
      </p>
      <p className="text-sm text-muted">
        <bdi>{job.location}</bdi> · {t.workModes[job.workMode]}
        {job.publishedAt && (
          <>
            {" · "}
            <time dateTime={job.publishedAt}>{ago(job.publishedAt, locale)}</time>
          </>
        )}
      </p>
    </>
  );
}

type Cards = { t: Dictionary; locale: Locale; jobs: Job[]; empty?: string };

export function JobCards({ t, locale, jobs, empty = t.noJobs }: Cards) {
  if (!jobs.length) return <p className="card text-muted">{empty}</p>;
  return jobs.map((job) => (
    <article key={job.id} className="card">
      <div className="flex items-start justify-between gap-3">
        <h3 dir="auto" className="min-w-0 text-lg break-words">
          <Link href={`/${locale}/jobs/${job.id}`}>{job.title}</Link>
        </h3>
        {job.state !== "open" && <span className="tag shrink-0">{t.jobStates[job.state]}</span>}
      </div>
      <JobFacts t={t} locale={locale} job={job} />
    </article>
  ));
}
