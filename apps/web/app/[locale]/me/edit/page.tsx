import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ProfileForm } from "../../../../components/forms";
import { getMe } from "../../../../lib/api";
import { open, type PageProps } from "../../../../lib/page";

export async function generateMetadata(props: PageProps): Promise<Metadata> {
  return { title: (await open(props)).t.editProfile, robots: { index: false } };
}

export default async function Edit(props: PageProps) {
  const { t, home } = await open(props);
  const me = await getMe();
  if (!me) redirect(`${home}/sign-in`);
  return (
    <section className="card">
      <h1 className="mb-4 text-2xl">{t.editProfile}</h1>
      <ProfileForm t={t} me={me} home={home} />
    </section>
  );
}
