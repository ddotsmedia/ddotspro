"use client";

import type { Audience, Me, ProfileAudiences } from "@relay/contracts";
import { useRouter } from "next/navigation";
import { type FormEvent, type ReactNode, useId, useRef, useState } from "react";
import { send } from "../lib/client";
import type { Dictionary, Locale } from "../lib/i18n";

type T = { t: Dictionary };

/** Shared form behaviour: one request at a time, and a result that is announced. */
export function useSubmit(t: Dictionary) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const submit =
    (work: (data: FormData, form: HTMLFormElement) => Promise<string | null>, done?: string) =>
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      const form = event.currentTarget;
      if (busy) return;
      setBusy(true);
      setResult(null);
      const error = await work(new FormData(form), form);
      setBusy(false);
      if (error) setResult({ ok: false, text: t.errors[error] ?? t.errors.generic ?? error });
      else if (done) setResult({ ok: true, text: done });
    };
  const status = (
    <p role="status" className={`min-h-6 text-sm ${result?.ok ? "text-brand" : "text-danger"}`}>
      {result?.text}
    </p>
  );
  return { busy, submit, status };
}

export function Field(props: { label: string; hint?: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-sm font-semibold">
        {props.label}
      </label>
      {props.children(id)}
      {props.hint && (
        <p id={`${id}-hint`} className="text-sm text-muted">
          {props.hint}
        </p>
      )}
    </div>
  );
}

export const Check = ({ name, label, ...rest }: { name: string; label: string } & Record<string, unknown>) => (
  <label className="flex min-h-11 items-center gap-3">
    <input type="checkbox" name={name} className="size-5 accent-brand" {...rest} />
    {label}
  </label>
);

export const text = (data: FormData, name: string) => String(data.get(name) ?? "");

export type AuthMode = "sign-in" | "sign-up";

export function AuthForm({ t, locale, mode }: T & { locale: Locale; mode: AuthMode }) {
  const router = useRouter();
  const { busy, submit, status } = useSubmit(t);
  const home = `/${locale}`;

  const choosing = mode === "sign-up";

  const work = async (data: FormData) => {
    const who = { email: text(data, "email"), password: text(data, "password") };
    const error = choosing
      ? await send("POST", "/auth/sign-up/email", {
          ...who,
          name: text(data, "name").trim(),
          isAdult: data.has("isAdult"),
        })
      : await send("POST", "/auth/sign-in/email", who);
    if (!error) {
      router.push(home);
      router.refresh();
    }
    return error;
  };

  return (
    // post keeps a password out of the address bar if the form is sent before scripts load
    <form method="post" onSubmit={submit(work)} className="flex flex-col gap-4">
      {choosing && (
        <Field label={t.name}>
          {(id) => <input id={id} name="name" className="input" autoComplete="name" maxLength={80} required />}
        </Field>
      )}
      <Field label={t.email}>
        {(id) => <input id={id} name="email" type="email" dir="ltr" className="input" autoComplete="email" required />}
      </Field>
      <Field label={t.password} {...(choosing && { hint: t.passwordHint })}>
        {(id) => (
          <input
            id={id}
            name="password"
            type="password"
            dir="ltr"
            className="input"
            autoComplete={choosing ? "new-password" : "current-password"}
            minLength={choosing ? 10 : undefined}
            maxLength={128}
            aria-describedby={choosing ? `${id}-hint` : undefined}
            required
          />
        )}
      </Field>
      {choosing && <Check name="isAdult" label={t.adult} required />}
      <button type="submit" className="btn btn-primary" disabled={busy}>
        {choosing ? t.signUp : t.signIn}
      </button>
      {status}
    </form>
  );
}

export function Composer({ t, community }: T & { community?: string }) {
  const router = useRouter();
  const { busy, submit, status } = useSubmit(t);
  // Kept until a post succeeds, so sending again after a lost reply cannot publish it twice.
  const key = useRef<string | null>(null);

  const work = async (data: FormData, form: HTMLFormElement) => {
    key.current ??= crypto.randomUUID();
    const title = text(data, "title").trim();
    const body = {
      kind: data.get("kind") === "question" ? "question" : "post",
      ...(title && { title }),
      body: text(data, "body"),
      audience: data.get("audience") === "members" ? "members" : "everyone",
      aiAssisted: data.has("aiAssisted"),
      ...(community && { community }),
    };
    const error = await send("POST", "/posts", body, { "idempotency-key": key.current });
    if (!error) {
      key.current = null;
      form.reset();
      router.refresh();
    }
    return error;
  };

  return (
    <details className="card">
      <summary className="flex min-h-11 cursor-pointer items-center rounded-xl border border-control px-4 font-semibold text-muted">
        {t.composeTitle}
      </summary>
      <form
        method="post"
        onSubmit={submit(work)}
        // A changed text is a new post, not a repeat of the last attempt.
        onInput={() => {
          key.current = null;
        }}
        className="mt-4 flex flex-col gap-4"
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t.kind}>
            {(id) => (
              <select id={id} name="kind" className="input">
                <option value="post">{t.post}</option>
                <option value="question">{t.question}</option>
              </select>
            )}
          </Field>
          <Field label={t.audience}>
            {(id) => (
              <select id={id} name="audience" className="input">
                <option value="everyone">{t.everyone}</option>
                <option value="members">{t.members}</option>
              </select>
            )}
          </Field>
        </div>
        <Field label={`${t.title} (${t.optional})`}>
          {(id) => <input id={id} name="title" dir="auto" className="input" maxLength={200} />}
        </Field>
        <Field label={t.body}>
          {(id) => <textarea id={id} name="body" dir="auto" rows={5} className="input" maxLength={10_000} required />}
        </Field>
        <Check name="aiAssisted" label={t.aiAssisted} />
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {t.publish}
        </button>
        {status}
      </form>
    </details>
  );
}

const AUDIENCES = ["everyone", "members", "connections", "recruiters", "only_me"] as const;

export function ProfileForm({ t, me, home }: T & { me: Me; home: string }) {
  const router = useRouter();
  const { busy, submit, status } = useSubmit(t);
  const { profile } = me;

  const work = async (data: FormData) => {
    const who = (field: keyof ProfileAudiences) => text(data, `who-${field}`) as Audience;
    const handle = text(data, "handle");
    const error = await send("PATCH", "/me/profile", {
      handle,
      displayName: text(data, "displayName"),
      headline: text(data, "headline"),
      about: text(data, "about"),
      location: text(data, "location"),
      openToWork: data.has("openToWork"),
      audiences: {
        headline: who("headline"),
        about: who("about"),
        location: who("location"),
        openToWork: who("openToWork"),
      },
    });
    if (!error) {
      router.push(`${home}/in/${handle}`);
      router.refresh();
    }
    return error;
  };

  const audience = (field: keyof ProfileAudiences, label: string) => (
    <select
      name={`who-${field}`}
      aria-label={`${t.whoSees}: ${label}`}
      defaultValue={me.audiences[field]}
      className="input sm:w-40"
    >
      {AUDIENCES.map((a) => (
        <option key={a} value={a}>
          {t[a]}
        </option>
      ))}
    </select>
  );
  const line = (field: "headline" | "location", label: string, max: number) => (
    <Field label={label}>
      {(id) => (
        <div className="flex gap-2 max-sm:flex-col">
          <input
            id={id}
            name={field}
            dir="auto"
            className="input"
            maxLength={max}
            defaultValue={profile[field] ?? ""}
          />
          {audience(field, label)}
        </div>
      )}
    </Field>
  );

  return (
    <form method="post" onSubmit={submit(work)} className="flex flex-col gap-5">
      <Field label={t.displayName}>
        {(id) => (
          <input
            id={id}
            name="displayName"
            dir="auto"
            className="input"
            maxLength={80}
            defaultValue={profile.displayName}
            required
          />
        )}
      </Field>
      <Field label={t.handle} hint={t.handleHint}>
        {(id) => (
          <input
            id={id}
            name="handle"
            dir="ltr"
            className="input"
            pattern="[a-z0-9][a-z0-9\-]{2,39}"
            aria-describedby={`${id}-hint`}
            defaultValue={profile.handle}
            required
          />
        )}
      </Field>
      {line("headline", t.headline, 160)}
      {line("location", t.location, 80)}
      <Field label={t.about}>
        {(id) => (
          <div className="flex flex-col gap-2">
            <textarea
              id={id}
              name="about"
              dir="auto"
              rows={6}
              className="input"
              maxLength={3000}
              defaultValue={profile.about ?? ""}
            />
            {audience("about", t.about)}
          </div>
        )}
      </Field>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Check name="openToWork" label={t.openToWork} defaultChecked={profile.openToWork ?? false} />
        {audience("openToWork", t.openToWork)}
      </div>
      <p className="text-sm text-muted">{t.recruitersNote}</p>
      <p className="text-sm text-muted">{t.privateNote}</p>
      <button type="submit" className="btn btn-primary" disabled={busy}>
        {t.save}
      </button>
      {status}
    </form>
  );
}

/** A button that sends one change, then shows the page as it now is. */
export function ActionButton(props: {
  t: Dictionary;
  label: string;
  method: "POST" | "PUT" | "DELETE";
  path: string;
  body?: object;
  /** Asked before sending. */
  question?: string;
  /** Where to go once it worked. */
  after?: string | undefined;
  pressed?: boolean;
  /** What the button acts on, for screen readers when many buttons share a label. */
  describe?: string;
  className?: string;
}) {
  const { t, label, describe, method, path, body, question, after, pressed, className = "btn" } = props;
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  return (
    <>
      <button
        type="button"
        className={className}
        aria-pressed={pressed}
        disabled={busy}
        onClick={async () => {
          if (question && !confirm(question)) return;
          setBusy(true);
          const failed = await send(method, path, body);
          setBusy(false);
          setError(failed ? (t.errors[failed] ?? t.errors.generic) : undefined);
          if (failed) return;
          if (after) router.push(after);
          router.refresh();
        }}
      >
        {label}
        {describe && <span className="sr-only"> {describe}</span>}
      </button>
      <span role="status" className="text-sm text-danger empty:absolute">
        {error}
      </span>
    </>
  );
}
