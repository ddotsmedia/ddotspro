import type { MyCompany } from "@relay/contracts";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { CompanyForm } from "../../../../components/work-forms";
import { apiGet } from "../../../../lib/api";
import { open, type PageProps } from "../../../../lib/page";

export async function generateMetadata(props: PageProps): Promise<Metadata> {
  return { title: (await open(props)).t.myCompanies, robots: { index: false } };
}

export default async function MyCompanies(props: PageProps) {
  const { t, home } = await open(props);
  const mine = await apiGet<MyCompany[]>("/v1/me/companies");
  if (!mine) redirect(`${home}/sign-in`);
  return (
    <div className="flex flex-col gap-6">
      <section className="card">
        <h1 className="mb-3 text-2xl">{t.myCompanies}</h1>
        {!mine.length && <p className="text-muted">{t.noCompanies}</p>}
        <ul>
          {mine.map((c) => (
            <li key={c.slug}>
              <Link href={`${home}/company/${c.slug}`} className="link inline-flex min-h-11 items-center">
                <bdi>{c.name}</bdi>
              </Link>
            </li>
          ))}
        </ul>
      </section>
      <section className="card">
        <h2 className="mb-4 text-xl">{t.createCompany}</h2>
        <CompanyForm t={t} home={home} />
      </section>
    </div>
  );
}
