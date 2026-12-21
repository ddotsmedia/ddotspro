"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { getDictionary, isLocale } from "../../lib/i18n";

export default function NotFound() {
  const { locale: raw } = useParams<{ locale: string }>();
  const locale = isLocale(raw) ? raw : "en";
  const t = getDictionary(locale);
  return (
    <section className="card">
      <h1 className="text-2xl">{t.notFound}</h1>
      <p className="mt-2 mb-4 text-muted">{t.notFoundNote}</p>
      <Link href={`/${locale}`} className="btn">
        {t.goHome}
      </Link>
    </section>
  );
}
