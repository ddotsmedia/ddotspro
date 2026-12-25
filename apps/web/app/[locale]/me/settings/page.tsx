import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ActionForm } from "../../../../components/action-form";
import { getMe } from "../../../../lib/api";
import { open, type PageProps } from "../../../../lib/page";

export async function generateMetadata(props: PageProps): Promise<Metadata> {
  return { title: (await open(props)).t.settings, robots: { index: false } };
}

export default async function Settings(props: PageProps) {
  const { t, home } = await open(props);
  const me = await getMe();
  if (!me) redirect(`${home}/sign-in`);
  const pages = [
    ["/me/edit", t.editProfile],
    ["/notifications", t.digest],
    ["/connections", t.blocked],
    ["/me/age-check", t.ageCheck],
    ["/me/decisions", t.decisions],
  ];
  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl">{t.settings}</h1>
      <section className="card">
        <h2 className="text-xl">{t.account}</h2>
        <p className="mt-1 break-words text-muted">
          {t.signedInAs} <bdi>{me.email}</bdi>
        </p>
        <ul className="mt-3 divide-y divide-line">
          {pages.map(([path, label]) => (
            <li key={path}>
              <Link href={`${home}${path}`} className="flex min-h-12 items-center font-semibold text-brand">
                {label}
              </Link>
            </li>
          ))}
        </ul>
      </section>
      <section className="card">
        <h2 className="text-xl">{t.changePassword}</h2>
        <p className="mt-1 mb-4 text-muted">{t.changePasswordNote}</p>
        <ActionForm
          t={t}
          method="POST"
          path="/auth/change-password"
          body={{ revokeOtherSessions: true }}
          action={t.changePassword}
          done={t.passwordChanged}
          primary
          fields={[
            { name: "currentPassword", label: t.currentPassword, kind: "current-password", max: 128 },
            { name: "newPassword", label: t.newPassword, kind: "new-password", hint: t.passwordHint, min: 10, max: 128 },
          ]}
        />
      </section>
    </div>
  );
}
