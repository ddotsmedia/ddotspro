import type { SkillView } from "@relay/contracts";
import { apiGet } from "../lib/api";
import type { Dictionary } from "../lib/i18n";
import { ActionForm } from "./action-form";
import { ActionButton } from "./forms";

/** A member's skills, most endorsed first. Connections can endorse; the owner adds and removes. */
export async function Skills({ t, handle, isMe, signedIn }: { t: Dictionary; handle: string; isMe: boolean; signedIn: boolean }) {
  const skills = await apiGet<SkillView[]>(`/v1/profiles/${handle}/skills`);
  if (!skills || (!isMe && skills.length === 0)) return null;
  return (
    <section className="card flex flex-col gap-3">
      <h2 className="text-xl">{t.skills}</h2>
      {skills.length === 0 && <p className="text-muted">{t.noSkills}</p>}
      <ul className="flex flex-col gap-2">
        {skills.map((s) => (
          <li key={s.id} className="flex flex-wrap items-center gap-3">
            <bdi className="font-semibold">{s.name}</bdi>
            {s.endorsements > 0 && <span className="tag">{s.endorsements}</span>}
            {isMe ? (
              <ActionButton t={t} label={t.removeSkill} method="DELETE" path={`/me/skills/${s.id}`} describe={s.name} className="text-btn text-danger" />
            ) : (
              signedIn && (
                <ActionButton
                  t={t}
                  label={s.endorsedByMe ? t.endorsed : t.endorse}
                  method={s.endorsedByMe ? "DELETE" : "PUT"}
                  path={`/skills/${s.id}/endorsement`}
                  pressed={s.endorsedByMe}
                />
              )
            )}
          </li>
        ))}
      </ul>
      {isMe && (
        <details>
          <summary className="text-btn text-brand">{t.addSkill}</summary>
          <div className="pt-3">
            <ActionForm
              t={t}
              fields={[{ name: "name", label: t.skillName, max: 60 }]}
              action={t.add}
              method="POST"
              path="/me/skills"
            />
          </div>
        </details>
      )}
    </section>
  );
}
