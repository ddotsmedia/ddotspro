import type { SaveKind } from "@relay/contracts";
import { getSaves } from "../lib/api";
import type { Dictionary } from "../lib/i18n";
import { ActionButton } from "./forms";

/** Bookmark or un-bookmark one post, job or event. Shown only to signed-in members. */
export async function SaveButton({ t, kind, id }: { t: Dictionary; kind: SaveKind; id: string }) {
  const saves = await getSaves();
  if (!saves) return null;
  const saved = saves.some((s) => s.kind === kind && s.id === id);
  return (
    <ActionButton
      t={t}
      label={saved ? t.unsave : t.save}
      method={saved ? "DELETE" : "PUT"}
      path={`/saves/${kind}/${id}`}
      pressed={saved}
    />
  );
}
