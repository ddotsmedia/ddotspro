"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { send } from "../lib/client";
import type { Dictionary } from "../lib/i18n";
import { Field, text, useSubmit } from "./forms";

type Props = {
  t: Dictionary;
  label: string;
  action: string;
  path: string;
  /** The name the API gives to the id the sender chooses. */
  idField: "id" | "clientId";
  extra?: Record<string, string>;
  after?: string;
};

/** One text box that sends a reply or a message exactly once. */
export function WriteForm({ t, label, action, path, idField, extra, after }: Props) {
  const router = useRouter();
  const { busy, submit, status } = useSubmit(t);
  // Kept until the text is stored, so a retry after a lost answer cannot send it twice.
  const id = useRef<string | null>(null);

  const work = async (data: FormData, form: HTMLFormElement) => {
    id.current ??= crypto.randomUUID();
    const error = await send("POST", path, { ...extra, [idField]: id.current, body: text(data, "body") });
    if (!error) {
      id.current = null;
      form.reset();
      if (after) router.push(after);
      router.refresh();
    }
    return error;
  };

  return (
    <form
      method="post"
      onSubmit={submit(work)}
      onInput={() => {
        id.current = null;
      }}
      className="card flex flex-col gap-4"
    >
      <Field label={label}>
        {(field) => (
          <textarea id={field} name="body" dir="auto" rows={4} className="input" maxLength={5_000} required />
        )}
      </Field>
      <button type="submit" className="btn btn-primary" disabled={busy}>
        {action}
      </button>
      {status}
    </form>
  );
}

const CHECK_EVERY = 20_000;

/** Shows new messages as they arrive. Checks now and then instead while the live connection is down. */
export function LiveRefresh() {
  const router = useRouter();
  useEffect(() => {
    let socket: WebSocket | undefined;
    const connect = () => {
      socket = new WebSocket(`${location.origin.replace(/^http/, "ws")}/api/v1/live`);
      socket.onmessage = (event) => {
        if (JSON.parse(event.data).type !== "ready") router.refresh();
      };
    };
    connect();
    const timer = setInterval(() => {
      if (document.hidden || socket?.readyState === WebSocket.OPEN) return;
      router.refresh();
      if (socket?.readyState === WebSocket.CLOSED) connect();
    }, CHECK_EVERY);
    return () => {
      clearInterval(timer);
      socket?.close();
    };
  }, [router]);
  return null;
}

export function DigestForm({ t, digest }: { t: Dictionary; digest: string }) {
  const { busy, submit, status } = useSubmit(t);
  const work = (data: FormData) => send("PATCH", "/notifications/settings", { digest: text(data, "digest") });
  return (
    <form method="post" onSubmit={submit(work, t.saved)} className="card flex flex-col gap-4">
      <Field label={t.digest}>
        {(id) => (
          <select id={id} name="digest" className="input" defaultValue={digest}>
            {Object.entries(t.digests).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        )}
      </Field>
      <button type="submit" className="btn" disabled={busy}>
        {t.save}
      </button>
      {status}
    </form>
  );
}
