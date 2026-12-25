import type { ExperienceView } from "@relay/contracts";
import { apiGet } from "../lib/api";
import type { Dictionary, Locale } from "../lib/i18n";
import { ActionForm } from "./action-form";
import { ActionButton } from "./forms";

type Props = { t: Dictionary; locale: Locale };
type Kind = ExperienceView["kind"];
const AUDIENCES = ["everyone", "members", "connections", "recruiters", "only_me"] as const;

const month = (value: string, locale: Locale) =>
  new Intl.DateTimeFormat(locale, { month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${value}-01`));

function EntryForm({ t, kind, entry }: { t: Dictionary; kind: Kind; entry?: ExperienceView }) {
  const work = kind === "work";
  return (
    <ActionForm
      // A saved entry starts a fresh form, so its fields show what was stored.
      key={JSON.stringify(entry)}
      t={t}
      method={entry ? "PUT" : "POST"}
      path={entry ? `/me/experience/${entry.id}` : "/me/experience"}
      body={{ kind }}
      action={entry ? t.save : t.add}
      primary
      fields={[
        { name: "title", label: work ? t.jobTitle : t.course, max: 120, value: entry?.title },
        { name: "organization", label: work ? t.employer : t.school, max: 120, value: entry?.organization },
        { name: "startMonth", label: t.startMonth, kind: "month", value: entry?.startMonth },
        {
          name: "endMonth",
          label: t.endMonth,
          kind: "month",
          hint: t.endMonthHint,
          optional: true,
          value: entry?.endMonth ?? undefined,
        },
        {
          name: "description",
          label: t.description,
          kind: "long",
          max: 2000,
          optional: true,
          value: entry?.description ?? undefined,
        },
        {
          name: "audience",
          label: t.audience,
          kind: "choice",
          options: Object.fromEntries(AUDIENCES.map((a) => [a, t[a]])),
          value: entry?.audience ?? "everyone",
        },
      ]}
    />
  );
}

/** Work history and education, current first. The owner adds, edits and removes entries in place. */
export async function Experience({ t, locale, handle, isMe, asGuest }: Props & { handle: string; isMe: boolean; asGuest: boolean }) {
  const all = (await apiGet<ExperienceView[]>(`/v1/profiles/${handle}/experience${asGuest ? "?as=guest" : ""}`)) ?? [];
  return (["work", "education"] as const).map((kind) => {
    const entries = all.filter((e) => e.kind === kind);
    if (!entries.length && !isMe) return null;
    return (
      <section key={kind} className="card">
        <h2 className="text-xl">{kind === "work" ? t.experience : t.education}</h2>
        {!entries.length && <p className="mt-2 text-muted">{kind === "work" ? t.noExperience : t.noEducation}</p>}
        <ul className="divide-y divide-line">
          {entries.map((e) => (
            <li key={e.id} className="py-4">
              <h3 className="break-words">
                <bdi>{e.title}</bdi>
              </h3>
              <p className="break-words">
                <bdi>{e.organization}</bdi>
              </p>
              <p className="text-sm text-muted">
                {month(e.startMonth, locale)} – {e.endMonth ? month(e.endMonth, locale) : t.present}
                {e.audience && e.audience !== "everyone" && (
                  <>
                    {" · "}
                    {t.whoSees}: {t[e.audience]}
                  </>
                )}
              </p>
              {e.description && (
                <p dir="auto" className="mt-2 break-words whitespace-pre-line">
                  {e.description}
                </p>
              )}
              {isMe && (
                <div className="mt-1 flex flex-wrap items-start gap-x-4">
                  <details className="open:w-full">
                    <summary className="text-btn text-brand">
                      {t.edit} <span className="sr-only">{e.title}</span>
                    </summary>
                    <div className="py-3">
                      <EntryForm t={t} kind={kind} entry={e} />
                    </div>
                  </details>
                  <ActionButton
                    t={t}
                    label={t.remove}
                    method="DELETE"
                    path={`/me/experience/${e.id}`}
                    question={t.confirmRemoveEntry}
                    className="text-btn text-danger"
                  />
                </div>
              )}
            </li>
          ))}
        </ul>
        {isMe && (
          <details className="mt-2">
            <summary className="text-btn text-brand">{kind === "work" ? t.addExperience : t.addEducation}</summary>
            <div className="pt-3">
              <EntryForm t={t} kind={kind} />
            </div>
          </details>
        )}
      </section>
    );
  });
}
