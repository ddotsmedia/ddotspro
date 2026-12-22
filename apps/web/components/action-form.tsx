"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { request, send } from "../lib/client";
import type { Dictionary } from "../lib/i18n";
import { Check, Field, text, useSubmit } from "./forms";

/** The same limits the API enforces, checked here to save a pointless upload. */
const SAMPLE_TYPES = ["application/pdf", "image/png", "image/jpeg", "image/webp"];
const SAMPLE_MAX_BYTES = 10 * 1024 * 1024;

type FieldSpec = {
  name: string;
  label: string;
  kind?: "line" | "long" | "number" | "check" | "choice" | "yes-no" | "datetime" | "month" | "current-password" | "new-password";
  /** For a choice: value and text of each option. */
  options?: Record<string, string>;
  hint?: string;
  value?: string | undefined;
  min?: number;
  max?: number;
  optional?: boolean;
};

type Props = {
  t: Dictionary;
  fields: FieldSpec[];
  action: string;
  method: "POST" | "PUT" | "PATCH";
  path: string;
  /** Sent along with the fields. */
  body?: Record<string, unknown>;
  done?: string;
  primary?: boolean;
};

const read = (data: FormData, { name, kind }: FieldSpec) => {
  if (kind === "check") return data.has(name);
  const typed = text(data, name);
  // A password is sent exactly as typed.
  if (kind?.endsWith("password")) return typed;
  const value = typed.trim();
  if (kind === "yes-no") return value === "yes";
  if (value === "") return undefined;
  // A datetime-local value is in the visitor's own time zone; the API gets the exact instant.
  if (kind === "datetime") return new Date(value).toISOString();
  return kind === "number" ? Number(value) : value;
};

/** A short form described by its fields, so a page can place one without a component of its own. */
export function ActionForm({ t, fields, action, method, path, body, done, primary }: Props) {
  const router = useRouter();
  const { busy, submit, status } = useSubmit(t);
  const work = async (data: FormData, form: HTMLFormElement) => {
    const values = Object.fromEntries(fields.map((f) => [f.name, read(data, f)]));
    const error = await send(method, path, { ...body, ...values });
    if (!error) {
      form.reset();
      router.refresh();
    }
    return error;
  };
  return (
    <form method="post" onSubmit={submit(work, done)} className="flex flex-col gap-4">
      {fields.map((f) => {
        if (f.kind === "check") return <Check key={f.name} name={f.name} label={f.label} />;
        const label = f.optional ? `${f.label} (${t.optional})` : f.label;
        return (
          <Field key={f.name} label={label} {...(f.hint && { hint: f.hint })}>
            {(id) => {
              const same = {
                id,
                name: f.name,
                className: "input",
                defaultValue: f.value,
                required: !f.optional,
                "aria-describedby": f.hint && `${id}-hint`,
              };
              if (f.kind === "choice" || f.kind === "yes-no") {
                return (
                  <select {...same}>
                    {Object.entries(f.options ?? {}).map(([value, name]) => (
                      <option key={value} value={value}>
                        {name}
                      </option>
                    ))}
                  </select>
                );
              }
              if (f.kind === "long")
                return <textarea {...same} dir="auto" rows={3} minLength={f.min} maxLength={f.max} />;
              if (f.kind === "number") return <input {...same} type="number" min={f.min} max={f.max} />;
              if (f.kind === "datetime") return <input {...same} type="datetime-local" />;
              // Browsers without a month picker show a text box, which takes the same form.
              if (f.kind === "month")
                return <input {...same} type="month" placeholder={t.monthExample} pattern="(19|20)\d{2}-(0[1-9]|1[0-2])" />;
              if (f.kind === "current-password" || f.kind === "new-password")
                return (
                  <input {...same} type="password" dir="ltr" autoComplete={f.kind} minLength={f.min} maxLength={f.max} />
                );
              return <input {...same} dir="auto" minLength={f.min} maxLength={f.max} />;
            }}
          </Field>
        );
      })}
      <button type="submit" className={`btn ${primary ? "btn-primary" : ""}`} disabled={busy}>
        {action}
      </button>
      {status}
    </form>
  );
}

export function UploadForm({ t, sampleId }: { t: Dictionary; sampleId: string }) {
  const router = useRouter();
  const { busy, submit, status } = useSubmit(t);
  const work = async (data: FormData, form: HTMLFormElement) => {
    const file = data.get("file");
    if (!(file instanceof File) || !SAMPLE_TYPES.includes(file.type)) return "file_type";
    if (file.size > SAMPLE_MAX_BYTES) return "file_size";
    const about = text(data, "description").trim();
    const error = await send(
      "POST",
      `/work-samples/${sampleId}/versions${about && `?description=${encodeURIComponent(about)}`}`,
      file,
    );
    if (!error) {
      form.reset();
      router.refresh();
    }
    return error;
  };
  return (
    <form method="post" onSubmit={submit(work)} className="flex flex-col gap-4">
      <Field label={t.file} hint={t.fileHint}>
        {(id) => (
          <input
            id={id}
            name="file"
            type="file"
            accept={SAMPLE_TYPES.join(",")}
            className="input"
            aria-describedby={`${id}-hint`}
            required
          />
        )}
      </Field>
      <Field label={`${t.whatChanged} (${t.optional})`}>
        {(id) => <input id={id} name="description" dir="auto" className="input" maxLength={500} />}
      </Field>
      <button type="submit" className="btn btn-primary" disabled={busy}>
        {t.upload}
      </button>
      {status}
    </form>
  );
}

/** Starts a check and hands the member over to the company that carries it out. */
export function StartAgeCheck({ t }: { t: Dictionary }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  return (
    <div>
      <button
        type="button"
        className="btn btn-primary"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          const result = await request<{ redirectUrl: string }>("POST", "/age-check");
          if (result.data) return location.assign(result.data.redirectUrl);
          setBusy(false);
          setError(t.errors[result.error] ?? t.errors.generic);
        }}
      >
        {t.startAgeCheck}
      </button>
      <p role="status" className="text-sm text-danger">
        {error}
      </p>
    </div>
  );
}
