"use client";

import { useRouter } from "next/navigation";
import type { ComponentProps } from "react";
import { send } from "../lib/client";
import type { Dictionary } from "../lib/i18n";
import { Field, text, useSubmit } from "./forms";

type T = { t: Dictionary };

function Line({ label, hint, ...input }: { label: string; hint?: string } & ComponentProps<"input">) {
  return (
    <Field label={label} {...(hint && { hint })}>
      {(id) => <input id={id} dir="auto" className="input" aria-describedby={hint && `${id}-hint`} {...input} />}
    </Field>
  );
}

function Choice({ label, name, options }: { label: string; name: string; options: Record<string, string> }) {
  return (
    <Field label={label}>
      {(id) => (
        <select id={id} name={name} className="input">
          {Object.entries(options).map(([value, name]) => (
            <option key={value} value={value}>
              {name}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}

export function CompanyForm({ t, home }: T & { home: string }) {
  const router = useRouter();
  const { busy, submit, status } = useSubmit(t);
  const work = async (data: FormData) => {
    const slug = text(data, "slug");
    const optional = ["website", "industry", "location", "about"].flatMap((name) => {
      const value = text(data, name).trim();
      return value ? [[name, value]] : [];
    });
    const error = await send("POST", "/companies", { slug, name: text(data, "name"), ...Object.fromEntries(optional) });
    if (!error) router.push(`${home}/company/${slug}`);
    return error;
  };
  return (
    <form method="post" onSubmit={submit(work)} className="flex flex-col gap-4">
      <Line label={t.companyName} name="name" maxLength={120} required />
      <Line
        label={t.companyAddress}
        hint={t.companyAddressHint}
        name="slug"
        dir="ltr"
        pattern="[a-z0-9][a-z0-9\-]{1,59}"
        required
      />
      <Line label={`${t.website} (${t.optional})`} name="website" type="url" dir="ltr" maxLength={300} />
      <Line label={`${t.industry} (${t.optional})`} name="industry" maxLength={80} />
      <Line label={`${t.location} (${t.optional})`} name="location" maxLength={120} />
      <Field label={`${t.about} (${t.optional})`}>
        {(id) => <textarea id={id} name="about" dir="auto" rows={4} className="input" maxLength={5_000} />}
      </Field>
      <button type="submit" className="btn btn-primary" disabled={busy}>
        {t.createCompany}
      </button>
      {status}
    </form>
  );
}

export function JobForm({ t, home, company }: T & { home: string; company: string }) {
  const router = useRouter();
  const { busy, submit, status } = useSubmit(t);
  const work = async (data: FormData) => {
    const [payMin, payMax] = [Number(text(data, "payMin")), Number(text(data, "payMax"))];
    if (payMax < payMin) return "pay_order";
    const error = await send("POST", `/companies/${company}/jobs`, {
      title: text(data, "title"),
      description: text(data, "description"),
      location: text(data, "location"),
      workMode: text(data, "workMode"),
      payMin,
      payMax,
      payCurrency: text(data, "payCurrency").toUpperCase(),
      payPeriod: text(data, "payPeriod"),
    });
    if (!error) {
      router.push(`${home}/company/${company}`);
      router.refresh();
    }
    return error;
  };
  return (
    <form method="post" onSubmit={submit(work)} className="flex flex-col gap-4">
      <Line label={t.jobTitle} name="title" minLength={3} maxLength={150} required />
      <Field label={t.description} hint={t.descriptionHint}>
        {(id) => (
          <textarea
            id={id}
            name="description"
            dir="auto"
            rows={8}
            className="input"
            minLength={30}
            maxLength={20_000}
            aria-describedby={`${id}-hint`}
            required
          />
        )}
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Line label={t.location} name="location" minLength={2} maxLength={120} required />
        <Choice label={t.workMode} name="workMode" options={t.workModes} />
        <Line label={t.payMin} name="payMin" type="number" min={1} step={1} required />
        <Line label={t.payMax} name="payMax" type="number" min={1} step={1} required />
        <Line
          label={t.currency}
          hint={t.currencyHint}
          name="payCurrency"
          dir="ltr"
          pattern="[A-Za-z]{3}"
          maxLength={3}
          required
        />
        <Choice label={t.payPeriod} name="payPeriod" options={t.payPeriods} />
      </div>
      <p className="text-sm text-muted">{t.reviewNote}</p>
      <button type="submit" className="btn btn-primary" disabled={busy}>
        {t.postJob}
      </button>
      {status}
    </form>
  );
}

export function ApplyForm({ t, jobId }: T & { jobId: string }) {
  const { busy, submit, status } = useSubmit(t);
  const work = async (data: FormData) => {
    const note = text(data, "note").trim();
    return send("POST", `/jobs/${jobId}/applications`, note ? { note } : {});
  };
  return (
    <form method="post" onSubmit={submit(work, t.applied)} className="card flex flex-col gap-4">
      <h2 className="text-xl">{t.apply}</h2>
      <Field label={`${t.applyNote} (${t.optional})`} hint={t.applyHint}>
        {(id) => (
          <textarea
            id={id}
            name="note"
            dir="auto"
            rows={4}
            className="input"
            maxLength={2_000}
            aria-describedby={`${id}-hint`}
          />
        )}
      </Field>
      <button type="submit" className="btn btn-primary" disabled={busy}>
        {t.apply}
      </button>
      {status}
    </form>
  );
}

export function ReportForm({ t, jobId }: T & { jobId: string }) {
  const { busy, submit, status } = useSubmit(t);
  const work = (data: FormData) => send("POST", `/jobs/${jobId}/reports`, { reason: text(data, "reason") });
  return (
    <details className="card">
      <summary className="cursor-pointer font-semibold">{t.report}</summary>
      <form method="post" onSubmit={submit(work, t.reported)} className="mt-4 flex flex-col gap-4">
        <Choice label={t.reportReason} name="reason" options={t.reasons} />
        <button type="submit" className="btn" disabled={busy}>
          {t.sendReport}
        </button>
        {status}
      </form>
    </details>
  );
}

export function VerifyForm({ t, company }: T & { company: string }) {
  const { busy, submit, status } = useSubmit(t);
  const work = (data: FormData) =>
    send("POST", `/companies/${company}/verification`, { domain: text(data, "domain").trim() });
  return (
    <details className="card">
      <summary className="cursor-pointer font-semibold">{t.verify}</summary>
      <form method="post" onSubmit={submit(work, t.verifySent)} className="mt-4 flex flex-col gap-4">
        <Line
          label={t.verifyDomain}
          hint={t.verifyHint}
          name="domain"
          dir="ltr"
          pattern="[A-Za-z0-9\-]+(\.[A-Za-z0-9\-]+)+"
          maxLength={253}
          required
        />
        <button type="submit" className="btn" disabled={busy}>
          {t.verifySend}
        </button>
        {status}
      </form>
    </details>
  );
}
