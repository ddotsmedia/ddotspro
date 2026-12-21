import type { MyCompany } from "@relay/contracts";
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { JobForm } from "../../../../../components/work-forms";
import { apiGet } from "../../../../../lib/api";
import { open, type PageProps } from "../../../../../lib/page";

type Props = PageProps<{ slug: string }>;

export async function generateMetadata(props: Props): Promise<Metadata> {
  return { title: (await open(props)).t.postJob, robots: { index: false } };
}

export default async function PostJob(props: Props) {
  const { t, home, params } = await open(props);
  const mine = await apiGet<MyCompany[]>("/v1/me/companies");
  if (!mine) redirect(`${home}/sign-in`);
  const company = mine.find((c) => c.slug === params.slug && c.canPostJobs);
  if (!company) notFound();
  return (
    <section className="card">
      <h1 className="text-2xl">{t.postJob}</h1>
      <p className="mb-4 text-muted">
        <bdi>{company.name}</bdi>
      </p>
      <JobForm t={t} home={home} company={company.slug} />
    </section>
  );
}
