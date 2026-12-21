import type { Metadata } from "next";
import Link from "next/link";
import { apiGet } from "../../../lib/api";
import { open, type PageProps } from "../../../lib/page";

type Found = { items: { id: string; kind: string; title: string; text: string; url: string }[] };

export async function generateMetadata(props: PageProps): Promise<Metadata> {
  return { title: (await open(props)).t.search, robots: { index: false } };
}

export default async function Search(props: PageProps) {
  const { t, home, query } = await open(props);
  const q = query("q")?.trim().slice(0, 100) ?? "";
  const type = query("type") ?? "";
  const kind = Object.hasOwn(t.kinds, type) ? type : "";
  const found =
    q.length > 1
      ? await apiGet<Found>(`/v1/search?limit=30&q=${encodeURIComponent(q)}${kind && `&type=${kind}`}`)
      : null;
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl">{t.search}</h1>
      <form role="search" className="card flex flex-wrap items-end gap-3">
        <label className="min-w-0 flex-1 basis-60 text-sm font-semibold">
          {t.searchLabel}
          <input
            type="search"
            name="q"
            dir="auto"
            className="input mt-1"
            defaultValue={q}
            minLength={2}
            maxLength={100}
            required
          />
        </label>
        <label className="text-sm font-semibold">
          {t.kind}
          <select name="type" className="input mt-1" defaultValue={kind}>
            <option value="">{t.allKinds}</option>
            {Object.entries(t.kinds).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" className="btn btn-primary">
          {t.search}
        </button>
      </form>
      {found && !found.items.length && <p className="card text-muted">{t.searchEmpty}</p>}
      {found?.items.map((item) => (
        <article key={`${item.kind}-${item.id}`} className="card">
          <span className="tag">{t.kinds[item.kind]}</span>
          <h2 dir="auto" className="mt-2 text-lg break-words">
            <Link href={`${home}${item.url}`}>{item.title}</Link>
          </h2>
          <p dir="auto" className="line-clamp-2 break-words text-muted">
            {item.text}
          </p>
        </article>
      ))}
    </div>
  );
}
