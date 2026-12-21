"use client";

import { useParams } from "next/navigation";
import { getDictionary, isLocale } from "../../lib/i18n";

export default function Broken() {
  const { locale } = useParams<{ locale: string }>();
  const t = getDictionary(isLocale(locale) ? locale : "en");
  return (
    <section role="alert" className="card">
      <h1 className="mb-4 text-2xl">{t.broken}</h1>
      <button type="button" className="btn" onClick={() => location.reload()}>
        {t.retry}
      </button>
    </section>
  );
}
