import type { WorkSamples } from "@relay/contracts";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ActionForm } from "../../../../components/action-form";
import { apiGet } from "../../../../lib/api";
import { open, type PageProps } from "../../../../lib/page";

export async function generateMetadata(props: PageProps): Promise<Metadata> {
  return { title: (await open(props)).t.workSamples, robots: { index: false } };
}

export default async function Samples(props: PageProps) {
  const { t, home } = await open(props);
  const mine = await apiGet<WorkSamples>("/v1/work-samples");
  if (!mine) redirect(`${home}/sign-in`);
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl">{t.workSamples}</h1>
      <p className="text-muted">{t.workSamplesNote}</p>
      {mine.items.map((s) => (
        <article key={s.id} className="card">
          <h2 dir="auto" className="text-lg break-words">
            <Link href={`${home}/me/work-samples/${s.id}`}>{s.title}</Link>
          </h2>
          <p className="text-sm text-muted">
            {t.versions}: {s.versions.length}
          </p>
        </article>
      ))}
      <section className="card">
        <h2 className="mb-3 text-xl">{t.addSample}</h2>
        <ActionForm
          t={t}
          action={t.add}
          method="POST"
          path="/work-samples"
          primary
          fields={[{ name: "title", label: t.title, max: 150 }]}
        />
      </section>
    </div>
  );
}
