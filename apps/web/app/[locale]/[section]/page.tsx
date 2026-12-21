import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { AuthForm, type AuthMode } from "../../../components/forms";
import { getMe } from "../../../lib/api";
import { open, type PageProps } from "../../../lib/page";

type Props = PageProps<{ section: string }>;

const AUTH: Record<string, AuthMode> = {
  "sign-in": "sign-in",
  "sign-up": "sign-up",
};

async function load(props: Props) {
  const page = await open(props);
  const { t, params } = page;
  const mode = AUTH[params.section];
  const soon = {
    networks: [t.networks, t.networksSoon],
    jobs: [t.jobs, t.jobsSoon],
    messages: [t.messages, t.messagesSoon],
  }[params.section];
  if (!mode && !soon) notFound();
  const titles = {
    "sign-in": t.signIn,
    "sign-up": t.signUp,
  };
  return { ...page, mode, title: mode ? titles[mode] : soon?.[0], note: soon?.[1] };
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  return { title: (await load(props)).title ?? null, robots: { index: false } };
}

export default async function Section(props: Props) {
  const { t, locale, home, mode, title, note } = await load(props);
  const me = await getMe();

  if (!mode) {
    if (!me) redirect(`${home}/sign-in`);
    return (
      <section className="card">
        <h1 className="text-2xl">{title}</h1>
        <p className="mt-3 font-semibold">{t.notReady}</p>
        <p className="text-muted">{note}</p>
      </section>
    );
  }

  if (me) redirect(home);
  return (
    <section className="card mx-auto max-w-md">
      <h1 className="mb-4 text-2xl">{title}</h1>
      <AuthForm t={t} locale={locale} mode={mode} />
      <div className="text-sm">
        {mode === "sign-in" ? (
          <p>
            {t.newHere}{" "}
            <Link href={`${home}/sign-up`} className="link">
              {t.signUp}
            </Link>
          </p>
        ) : (
          <p>
            {t.haveAccount}{" "}
            <Link href={`${home}/sign-in`} className="link">
              {t.signIn}
            </Link>
          </p>
        )}
      </div>
    </section>
  );
}
