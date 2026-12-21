import type { EventView } from "@relay/contracts";
import type { Metadata } from "next";
import Link from "next/link";
import { ActionForm } from "../../../components/action-form";
import { apiGet, getMe } from "../../../lib/api";
import { EventCard } from "../../../components/events";
import { open, type PageProps } from "../../../lib/page";

export async function generateMetadata(props: PageProps): Promise<Metadata> {
  const { t } = await open(props);
  return { title: t.events, description: t.eventsIntro };
}

export default async function Events(props: PageProps) {
  const { t, locale, home, query } = await open(props);
  const me = await getMe();
  const mine = Boolean(me) && query("scope") === "mine";
  const list = (await apiGet<EventView[]>(`/v1/events?scope=${mine ? "mine" : "upcoming"}`)) ?? [];
  return (
    <section className="flex flex-col gap-4">
      <h1 className="text-2xl">{t.events}</h1>
      <p className="text-muted">{t.eventsIntro}</p>
      {me && (
        <nav className="flex gap-2" aria-label={t.events}>
          <Link href={`${home}/events`} className={`btn ${mine ? "" : "btn-primary"}`} aria-current={mine ? undefined : "page"}>
            {t.upcomingEvents}
          </Link>
          <Link href={`${home}/events?scope=mine`} className={`btn ${mine ? "btn-primary" : ""}`} aria-current={mine ? "page" : undefined}>
            {t.myEvents}
          </Link>
        </nav>
      )}
      {list.length === 0 ? (
        <p className="card">{t.noEvents}</p>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2">
          {list.map((e) => (
            <EventCard key={e.id} t={t} locale={locale} home={home} e={e} />
          ))}
        </ul>
      )}
      {me && (
        <details className="card">
          <summary className="cursor-pointer text-lg font-semibold">{t.hostEvent}</summary>
          <div className="mt-4">
            <ActionForm
              t={t}
              method="POST"
              path="/events"
              action={t.hostEvent}
              primary
              fields={[
                { name: "title", label: t.eventTitle, min: 3, max: 120 },
                { name: "about", label: t.eventAbout, kind: "long", max: 5000 },
                { name: "startsAt", label: t.eventStarts, kind: "datetime" },
                { name: "online", label: t.eventFormat, kind: "yes-no", options: { yes: t.online, no: t.inPerson } },
                { name: "place", label: t.eventPlace, hint: t.eventPlaceHint, min: 2, max: 300 },
              ]}
            />
          </div>
        </details>
      )}
    </section>
  );
}
