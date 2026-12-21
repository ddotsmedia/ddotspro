import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ActionForm, StartAgeCheck } from "../../../../components/action-form";
import { apiGet } from "../../../../lib/api";
import { open, type PageProps } from "../../../../lib/page";

export async function generateMetadata(props: PageProps): Promise<Metadata> {
  return { title: (await open(props)).t.ageCheck, robots: { index: false } };
}

export default async function AgeCheck(props: PageProps) {
  const { t, home } = await open(props);
  const check = await apiGet<{ state: string; reasonCode: string | null }>("/v1/age-check");
  if (!check) redirect(`${home}/sign-in`);
  return (
    <section className="card flex flex-col gap-4">
      <h1 className="text-2xl">{t.ageCheck}</h1>
      <p className="text-muted">{t.ageCheckNote}</p>
      <p className="font-semibold">{t.ageStates[check.state]}</p>
      {(check.state === "none" || check.state === "rejected") && <StartAgeCheck t={t} />}
      {check.state === "rejected" && (
        <ActionForm
          t={t}
          action={t.sendAppeal}
          method="POST"
          path="/age-check/appeal"
          fields={[{ name: "text", label: t.appealText, hint: t.appealHint, kind: "long", min: 10, max: 2_000 }]}
        />
      )}
    </section>
  );
}
