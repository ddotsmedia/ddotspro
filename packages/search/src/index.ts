import { Client } from "@opensearch-project/opensearch";
import { and, eq, schema, type Db } from "@relay/db";

const { companies, experiences, jobs, posts, profiles, skills, users } = schema;

export type Kind = "person" | "post" | "company" | "job";
export interface SearchDoc { id: string; kind: Kind; title: string; text: string; ownerId: string | null; url: string }
export interface SearchIndex {
  upsert(doc: SearchDoc): Promise<void>;
  remove(kind: Kind, id: string): Promise<void>;
  query(q: string, kinds: Kind[], limit: number): Promise<SearchDoc[]>;
}

/**
 * Builds the public search document for one record, or null when it must not be
 * findable. Only fields whose audience is "everyone" are copied, so a private or
 * removed record can never appear in results, counts or suggestions.
 */
export async function buildDoc(db: Db, kind: Kind, id: string): Promise<SearchDoc | null> {
  switch (kind) {
    case "person": {
      const [r] = await db.select({ p: profiles, state: users.state }).from(profiles).innerJoin(users, eq(users.id, profiles.userId)).where(eq(profiles.userId, id)).limit(1);
      if (!r || r.state === "suspended" || r.state === "deleted") return null;
      const [listed, career] = await Promise.all([
        db.select({ name: skills.name }).from(skills).where(eq(skills.userId, id)),
        db.select({ title: experiences.title, organization: experiences.organization }).from(experiences)
          .where(and(eq(experiences.userId, id), eq(experiences.audience, "everyone"))),
      ]);
      const extra = [r.p.headlineAudience === "everyone" ? r.p.headline : null, r.p.locationAudience === "everyone" ? r.p.location : null,
        ...listed.map((s) => s.name), ...career.map((e) => `${e.title}, ${e.organization}`)];
      return { id, kind, title: r.p.displayName, text: extra.filter(Boolean).join(" · "), ownerId: id, url: `/in/${r.p.handle}` };
    }
    case "post": {
      const [p] = await db.select().from(posts).where(and(eq(posts.id, id), eq(posts.state, "published"), eq(posts.audience, "everyone"))).limit(1);
      return p ? { id, kind, title: p.title ?? p.body.slice(0, 80), text: p.body, ownerId: p.authorId, url: `/posts/${id}` } : null;
    }
    case "company": {
      const [c] = await db.select().from(companies).where(eq(companies.id, id)).limit(1);
      return c ? { id, kind, title: c.name, text: [c.industry, c.location, c.about].filter(Boolean).join(" · "), ownerId: null, url: `/company/${c.slug}` } : null;
    }
    case "job": {
      const [r] = await db.select({ j: jobs, c: companies }).from(jobs).innerJoin(companies, eq(companies.id, jobs.companyId)).where(and(eq(jobs.id, id), eq(jobs.state, "open"))).limit(1);
      return r ? { id, kind, title: r.j.title, text: `${r.c.name} · ${r.j.location} · ${r.j.description}`, ownerId: null, url: `/jobs/${id}` } : null;
    }
  }
}

/** Re-reads the record and makes the index match: upsert when findable, delete otherwise. */
export async function sync(db: Db, index: SearchIndex, kind: Kind, id: string) {
  const doc = await buildDoc(db, kind, id);
  if (doc) await index.upsert(doc);
  else await index.remove(kind, id);
}

/** Full repair pass: every record is re-read, so anything no longer public is removed. */
export async function reindexAll(db: Db, index: SearchIndex) {
  const sources = await Promise.all([
    db.select({ id: profiles.userId }).from(profiles).then((rows) => ["person", rows] as const),
    db.select({ id: posts.id }).from(posts).then((rows) => ["post", rows] as const),
    db.select({ id: companies.id }).from(companies).then((rows) => ["company", rows] as const),
    db.select({ id: jobs.id }).from(jobs).then((rows) => ["job", rows] as const),
  ]);
  let synced = 0;
  for (const [kind, rows] of sources) for (const { id } of rows) { await sync(db, index, kind, id); synced++; }
  return synced;
}

/** In-process index for tests and local development without OpenSearch. */
export function memoryIndex(): SearchIndex & { size(): number } {
  const docs = new Map<string, SearchDoc>();
  return {
    size: () => docs.size,
    async upsert(d) { docs.set(`${d.kind}:${d.id}`, d); },
    async remove(kind, id) { docs.delete(`${kind}:${id}`); },
    async query(q, kinds, limit) {
      const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
      return [...docs.values()]
        .filter((d) => kinds.includes(d.kind) && terms.every((t) => `${d.title} ${d.text}`.toLowerCase().includes(t)))
        .slice(0, limit);
    },
  };
}

export function openSearchIndex(node: string, name = "relay"): SearchIndex {
  const client = new Client({ node });
  const docId = (kind: Kind, id: string) => `${kind}:${id}`;
  return {
    async upsert(d) { await client.index({ index: name, id: docId(d.kind, d.id), body: d, refresh: false }); },
    async remove(kind, id) {
      await client.delete({ index: name, id: docId(kind, id) }, { ignore: [404] });
    },
    async query(q, kinds, limit) {
      const res = await client.search({
        index: name,
        body: {
          size: limit,
          query: { bool: { must: { multi_match: { query: q, fields: ["title^3", "text"], fuzziness: "AUTO" } }, filter: { terms: { kind: kinds } } } },
        },
      });
      return res.body.hits.hits.map((h) => h._source as SearchDoc);
    },
  };
}

export function searchFromEnv(): SearchIndex {
  return process.env.OPENSEARCH_URL ? openSearchIndex(process.env.OPENSEARCH_URL) : memoryIndex();
}
