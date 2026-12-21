import type { Company, JobList, MyCompany } from "@relay/contracts";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";
import { JobCards } from "../../../../components/jobs";
import { VerifyForm } from "../../../../components/work-forms";
import { apiGet } from "../../../../lib/api";
import { open, type PageProps } from "../../../../lib/page";

type Props = PageProps<{ slug: string }>;
const getCompany = cache((slug: string) => apiGet<Company>(`/v1/companies/${encodeURIComponent(slug)}`));

export async function generateMetadata(props: Props): Promise<Metadata> {
  const { params, home } = await open(props);
  const c = await getCompany(params.slug);
  if (!c) return {};
  return {
    title: c.name,
    description: c.about?.slice(0, 160) ?? null,
    alternates: { canonical: `${home}/company/${c.slug}` },
  };
}

export default async function CompanyPage(props: Props) {
  const { t, locale, home, params } = await open(props);
  const c = await getCompany(params.slug);
  if (!c) notFound();
  const [jobs, mine] = await Promise.all([
    apiGet<JobList>(`/v1/companies/${c.slug}/jobs`),
    apiGet<MyCompany[]>("/v1/me/companies"),
  ]);
  const role = mine?.find((m) => m.slug === c.slug);
  const canManage = role?.role === "owner" || role?.role === "admin";
  return (
    <div className="flex flex-col gap-6">
      <section className="card">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-3xl break-words">
              <bdi>{c.name}</bdi>
            </h1>
            <p className={c.verified ? "tag mt-1 inline-block" : "text-sm text-muted"}>
              {c.verified ? t.verified : t.notVerified}
            </p>
          </div>
          {role && (
            <Link href={`${home}/company/${c.slug}/staff`} className="btn">
              {t.staff}
            </Link>
          )}
          {role?.canPostJobs && (
            <Link href={`${home}/company/${c.slug}/post-job`} className="btn btn-primary">
              {t.postJob}
            </Link>
          )}
        </div>
        <p className="mt-2 text-sm text-muted">
          <bdi>{[c.industry, c.location].filter(Boolean).join(" · ")}</bdi>
        </p>
        {c.website && /^https?:/.test(c.website) && (
          <a href={c.website} rel="nofollow noopener noreferrer" className="link break-all" dir="ltr">
            {c.website}
          </a>
        )}
        {c.about && (
          <p dir="auto" className="mt-3 break-words whitespace-pre-line">
            {c.about}
          </p>
        )}
      </section>
      {canManage && !c.verified && <VerifyForm t={t} company={c.slug} />}
      <section className="flex flex-col gap-4">
        <h2 className="text-xl">{t.jobs}</h2>
        <JobCards t={t} locale={locale} jobs={jobs?.items ?? []} />
      </section>
    </div>
  );
}
