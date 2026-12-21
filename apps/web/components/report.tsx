import type { Dictionary } from "../lib/i18n";
import { ActionForm } from "./action-form";

export function Report({ t, kind, id }: { t: Dictionary; kind: "post" | "reply" | "profile"; id: string }) {
  return (
    <details className="text-sm">
      <summary className="flex min-h-11 cursor-pointer items-center font-semibold text-muted">{t.reportThis}</summary>
      <ActionForm
        t={t}
        action={t.sendReport}
        method="POST"
        path="/reports"
        body={{ targetKind: kind, targetId: id }}
        done={t.reported}
        fields={[
          { name: "reason", label: t.reportReason, kind: "choice", options: t.contentReasons },
          { name: "details", label: t.details, kind: "long", max: 2_000, optional: true },
        ]}
      />
    </details>
  );
}
