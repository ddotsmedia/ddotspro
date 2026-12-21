import type { EventView } from "@relay/contracts";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";
import { ActionButton } from "../../../../components/forms";
import { SaveButton } from "../../../../components/saves";
import { apiGet, getMe } from "../../../../lib/api";
import { open, type PageProps } from "../../../../lib/page";
import { when } from "../../../../components/events";

type Props = PageProps<{ id: string }>;
const getEvent = cache((id: string) => apiGet<EventView>(`/v1/events/${encodeURIComponent(id)}`));

export async function generateMetadata(props: Props): Promise<Metadata> {
  const { params } = await open(props);
  const e = await getEvent(params.id);
  return e ? { title: e.title, description: e.about.slice(0, 160) } : {};
}

export default async function EventPage(props: Props) {
  const { t, locale, home, params } = await open(props);
  const e = await getEvent(params.id);
  if (!e) notFound();
  const me = await getMe();
  const upcoming = !e.cancelled && new Date(e.startsAt).getTime() > Date.now();
  return (
    <article className="card flex flex-col gap-3">
      {e.cancelled && <p className="tag self-start">{t.cancelled}</p>}
      <h1 dir="auto" className="text-2xl break-words">
        {e.title}
      </h1>
      <p>{when(locale, e.startsAt)}</p>
      <p className="text-sm text-muted">
        {t.hostedBy}{" "}
        <Link href={`${home}/in/${e.hostHandle}`} className="link">
          <bdi>{e.hostName}</bdi>
        </Link>
        {" · "}
        {t.goingCount}: {e.going}
      </p>
      <p>
        <span className="tag">{e.online ? t.online : t.inPerson}</span>{" "}
        {e.place ? (
          e.online ? (
            <a href={e.place} className="link break-all" rel="noopener noreferrer nofollow" target="_blank">
              {e.place}
            </a>
          ) : (
            <bdi>{e.place}</bdi>
          )
        ) : (
          <span className="text-muted">{t.linkAfterRsvp}</span>
        )}
      </p>
      <p dir="auto" className="break-words whitespace-pre-line">
        {e.about}
      </p>
      {me && (
        <div className="flex flex-wrap gap-2">
          {upcoming && !e.isHost && (
            <ActionButton
              t={t}
              label={e.isGoing ? t.notGoing : t.imGoing}
              method={e.isGoing ? "DELETE" : "PUT"}
              path={`/events/${e.id}/rsvp`}
              className={`btn ${e.isGoing ? "" : "btn-primary"}`}
            />
          )}
          <SaveButton t={t} kind="event" id={e.id} />
          {e.isHost && !e.cancelled && (
            <ActionButton
              t={t}
              label={t.cancelEvent}
              method="POST"
              path={`/events/${e.id}/cancel`}
              question={t.confirmCancelEvent}
              className="btn text-danger"
            />
          )}
        </div>
      )}
    </article>
  );
}
