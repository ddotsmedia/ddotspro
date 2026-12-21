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
  const cursor = query("cursor");
  const [page, me] = await Promise.all([
    apiGet<JobList>(`/v1/jobs${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`),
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
      <JobCards t={t} locale={locale} jobs={page?.items ?? []} />
      {page?.nextCursor && (
        <Link href={`${home}/jobs?cursor=${page.nextCursor}`} className="btn">
          {t.olderJobs}
        </Link>
      )}
    </section>
  );
}
