import type { PeopleList } from "@relay/contracts";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ActionButton } from "../../../components/forms";
import { ConnectionButtons, Person } from "../../../components/people";
import { Suggestions } from "../../../components/suggestions";
import { apiGet } from "../../../lib/api";
import { open, type PageProps } from "../../../lib/page";

type Requests = { items: { handle: string; name: string; note: string | null }[] };

export async function generateMetadata(props: PageProps): Promise<Metadata> {
  return { title: (await open(props)).t.myConnections, robots: { index: false } };
}

export default async function Connections(props: PageProps) {
  const { t, home } = await open(props);
  const [requests, connections, blocked] = await Promise.all([
    apiGet<Requests>("/v1/network/requests"),
    apiGet<PeopleList>("/v1/network/connections"),
    apiGet<PeopleList>("/v1/me/blocks"),
  ]);
  if (!requests || !connections) redirect(`${home}/sign-in`);
  const row = "flex flex-wrap items-center justify-between gap-3 py-3";
  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl">{t.myConnections}</h1>
      <section className="card">
        <h2 className="text-xl">{t.requests}</h2>
        {!requests.items.length && <p className="text-muted">{t.noRequests}</p>}
        <ul className="divide-y divide-line">
          {requests.items.map((p) => (
            <li key={p.handle} className={row}>
              <div className="min-w-0">
                <Person home={home} {...p} />
                {p.note && (
                  <p dir="auto" className="mt-2 break-words">
                    {p.note}
                  </p>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <ConnectionButtons t={t} handle={p.handle} state="pending_incoming" />
              </div>
            </li>
          ))}
        </ul>
      </section>
      <section className="card">
        <h2 className="text-xl">
          {t.myConnections} ({connections.items.length})
        </h2>
        {!connections.items.length && <p className="text-muted">{t.noConnections}</p>}
        <ul className="divide-y divide-line">
          {connections.items.map((p) => (
            <li key={p.handle} className={row}>
              <Person home={home} {...p} />
            </li>
          ))}
        </ul>
      </section>
      <Suggestions t={t} home={home} />
      {!!blocked?.items.length && (
        <section className="card">
          <h2 className="text-xl">{t.blocked}</h2>
          <ul className="divide-y divide-line">
            {blocked.items.map((p) => (
              <li key={p.handle} className={row}>
                <bdi className="min-w-0 break-words">{p.name}</bdi>
                <div>
                  <ActionButton t={t} label={t.unblock} method="DELETE" path={`/people/${p.handle}/block`} />
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
