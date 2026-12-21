import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getSaves } from "../../../lib/api";
import { open, type PageProps } from "../../../lib/page";

export async function generateMetadata(props: PageProps): Promise<Metadata> {
  return { title: (await open(props)).t.savedItems, robots: { index: false } };
}

const PATHS = { post: "posts", job: "jobs", event: "events" } as const;

export default async function Saved(props: PageProps) {
  const { t, home } = await open(props);
  const saves = await getSaves();
  if (!saves) redirect(`${home}/sign-in`);
  return (
    <section className="flex flex-col gap-4">
      <h1 className="text-2xl">{t.savedItems}</h1>
      <p className="text-muted">{t.savedIntro}</p>
      {saves.length === 0 ? (
        <p className="card">{t.noSaved}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {saves.map((s) => (
            <li key={`${s.kind}-${s.id}`} className="card">
              <span className="tag">{t.savedKinds[s.kind]}</span>
              <h2 className="mt-2 text-lg">
                <Link href={`${home}/${PATHS[s.kind]}/${s.id}`} dir="auto" className="break-words">
                  {s.title}
                </Link>
              </h2>
              {s.detail && (
                <p className="text-sm text-muted">
                  <bdi>{s.detail}</bdi>
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
