import type { CommunityView } from "@relay/contracts";
import type { Metadata } from "next";
import Link from "next/link";
import { apiGet, getMe } from "../../../lib/api";
import { open, type PageProps } from "../../../lib/page";

export async function generateMetadata(props: PageProps): Promise<Metadata> {
  return { title: (await open(props)).t.networks };
}

export default async function Networks(props: PageProps) {
  const { t, locale, home } = await open(props);
  const me = await getMe();
  const all = (await apiGet<CommunityView[]>("/v1/communities")) ?? [];
  // The member's own networks come first; the rest keep their order.
  const sorted = [...all].sort((a, b) => Number(b.isMember) - Number(a.isMember));
  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl">{t.networks}</h1>
        {me && (
          <Link href={`${home}/connections`} className="btn">
            {t.myConnections}
          </Link>
        )}
      </div>
      <p className="text-muted">{t.networksIntro}</p>
      <ul className="grid gap-4 sm:grid-cols-2">
        {sorted.map((c) => (
          <li key={c.slug} className="card">
            <h2 className="text-lg">
              <Link href={`${home}/networks/${c.slug}`}>{locale === "ar" ? c.nameAr : c.name}</Link>
            </h2>
            <p>{locale === "ar" ? c.aboutAr : c.about}</p>
            <p className="mt-2 flex items-center gap-3 text-sm text-muted">
              {t.memberCount}: {c.members}
              {c.isMember && <span className="tag">{t.joined}</span>}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}
