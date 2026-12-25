import type { SuggestionList } from "@relay/contracts";
import Link from "next/link";
import { apiGet } from "../lib/api";
import type { Dictionary } from "../lib/i18n";
import { ActionButton } from "./forms";
import { Avatar } from "./posts";

/** A few people to follow, with the reason each one is shown. */
export async function Suggestions({ t, home }: { t: Dictionary; home: string }) {
  const people = (await apiGet<SuggestionList>("/v1/network/suggestions"))?.items ?? [];
  if (!people.length) return null;
  return (
    <section className="card">
      <h2 className="text-lg">{t.peopleToFollow}</h2>
      <p className="text-sm text-muted">{t.peopleToFollowNote}</p>
      <ul className="mt-2 divide-y divide-line">
        {people.map((p) => (
          <li key={p.handle} className="flex items-start gap-3 py-3">
            <Avatar name={p.name} />
            <div className="min-w-0 flex-1">
              <Link href={`${home}/in/${p.handle}`} className="font-semibold break-words">
                <bdi>{p.name}</bdi>
              </Link>
              {p.headline && (
                <p className="text-sm break-words text-muted">
                  <bdi>{p.headline}</bdi>
                </p>
              )}
              {p.sharedNetworks > 0 && (
                <p className="text-sm text-muted">
                  {t.sharedNetworks}: {p.sharedNetworks}
                </p>
              )}
              <ActionButton
                t={t}
                label={t.follow}
                describe={p.name}
                method="PUT"
                path={`/profiles/${p.handle}/follow`}
                className="text-btn text-brand"
              />
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
