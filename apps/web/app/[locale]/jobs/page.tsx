import type { JobList } from "@relay/contracts";
import type { Metadata } from "next";
import Link from "next/link";
import { JobCards } from "../../../components/jobs";
import { apiGet, getMe } from "../../../lib/api";
import { open, type PageProps } from "../../../lib/page";

export async function generateMetadata(props: PageProps): Promise<Metadata> {
  return { title: (await open(props)).t.jobs };
}

export default async function Jobs(props: PageProps) {
  const { t, locale, home, query } = await open(props);
  const mode = query("mode") ?? "";
  const filters = Object.entries({
    q: query("q")?.trim().slice(0, 100),
    location: query("location")?.trim().slice(0, 80),
    mode: Object.hasOwn(t.workModes, mode) ? mode : undefined,
  }).filter((pair): pair is [string, string] => Boolean(pair[1]));
  const chosen = Object.fromEntries(filters);
  const link = (cursor?: string | null) => new URLSearchParams([...filters, ...(cursor ? [["cursor", cursor]] : [])]);
  const [page, me] = await Promise.all([
    apiGet<JobList>(`/v1/jobs?${link(query("cursor"))}`),
    getMe(),
  ]);
  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl">{t.jobs}</h1>
        {me && (
          <Link href={`${home}/me/companies`} className="btn">
            {t.myCompanies}
          </Link>
        )}
      </div>
      <p className="text-muted">{t.jobsIntro}</p>
      <form role="search" aria-label={t.findJob} className="card grid items-end gap-3 sm:grid-cols-[2fr_1.5fr_1fr_auto]">
        <label className="text-sm font-semibold">
          {t.jobWords}
          <input type="search" name="q" dir="auto" className="input mt-1" defaultValue={chosen.q} maxLength={100} />
        </label>
        <label className="text-sm font-semibold">
          {t.location}
          <input name="location" dir="auto" className="input mt-1" defaultValue={chosen.location} maxLength={80} />
        </label>
        <label className="text-sm font-semibold">
          {t.workPlace}
          <select name="mode" className="input mt-1" defaultValue={chosen.mode ?? ""}>
            <option value="">{t.anyMode}</option>
            {Object.entries(t.workModes).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" className="btn btn-primary">
          {t.search}
        </button>
        {filters.length > 0 && (
          <Link href={`${home}/jobs`} className="link justify-self-start text-sm">
            {t.clearFilters}
          </Link>
        )}
      </form>
      <JobCards t={t} locale={locale} jobs={page?.items ?? []} empty={filters.length ? t.noJobsMatch : t.noJobs} />
      {page?.nextCursor && (
        <Link href={`${home}/jobs?${link(page.nextCursor)}`} className="btn">
          {t.olderJobs}
        </Link>
      )}
    </section>
  );
}
