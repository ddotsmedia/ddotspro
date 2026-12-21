import type { EventView } from "@relay/contracts";
import Link from "next/link";
import type { Dictionary, Locale } from "../lib/i18n";

export const when = (locale: Locale, iso: string) =>
  new Intl.DateTimeFormat(locale === "ar" ? "ar-AE" : "en-GB", { dateStyle: "full", timeStyle: "short", timeZone: "UTC" })
    .format(new Date(iso)) + " UTC";

export function EventCard({ t, locale, home, e }: { t: Dictionary; locale: Locale; home: string; e: EventView }) {
  return (
    <li className="card">
      <h2 className="text-lg">
        <Link href={`${home}/events/${e.id}`} dir="auto">
          {e.title}
        </Link>
      </h2>
      <p className="text-sm">{when(locale, e.startsAt)}</p>
      <p className="mt-2 flex flex-wrap items-center gap-3 text-sm text-muted">
        <span className="tag">{e.online ? t.online : t.inPerson}</span>
        {e.cancelled && <span className="tag">{t.cancelled}</span>}
        {e.isGoing && !e.isHost && <span className="tag">{t.imGoing}</span>}
        <span>
          {t.goingCount}: {e.going}
        </span>
        <span>
          {t.hostedBy} <bdi>{e.hostName}</bdi>
        </span>
      </p>
    </li>
  );
}
