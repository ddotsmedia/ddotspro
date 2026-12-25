import { and, createDb, eq, schema } from "@relay/db";
import { createAuth } from "./auth.js";
import { ownProfile } from "./members.js";

/** Invented people for local work and browser tests. Never for a real environment. */
if (process.env.NODE_ENV === "production") throw new Error("Seed data is for development only");

const PASSWORD = "relay-demo-only";
const people = [
  {
    name: "Leila Nasser", email: "leila@example.com",
    profile: {
      handle: "leila-nasser", headline: "Revenue operations accountant for online retail",
      about: "I untangle marketplace payouts and shorten month-end closes.",
      location: "Dubai, UAE", locationAudience: "members", openToWork: true,
    },
    post: {
      kind: "post", title: "The checklist that cut our close from six days to four",
      body: "We moved every reconciliation that does not need the final bank file to day minus two. The figures are fictional, but the order of steps is the one I use.",
    },
  },
  {
    name: "Noor Aziz", email: "noor@example.com",
    profile: { handle: "noor-aziz", headline: "Accounts assistant", location: "Sharjah, UAE" },
    post: {
      kind: "question", title: "How do I reconcile a refund split across two payouts?",
      body: "The bank shows two deductions against one AED 500 refund. How can I avoid counting it twice?",
    },
  },
  {
    name: "Priya Raman", email: "priya@example.com",
    profile: {
      handle: "priya-raman", headline: "Product designer",
      about: "Accessible checkout, forms and other places where people give up.", location: "Bengaluru, India",
    },
    post: {
      kind: "post", title: "Redesigning checkout for screen-reader users",
      body: "The biggest win was the smallest change: error messages that say which field, what is wrong and how to fix it, announced once.",
    },
  },
] as const;

const { companies, companyStaff, experiences, follows, jobs, moderators, posts, profiles, skills, users } = schema;
const { db, pool } = createDb();
const auth = createAuth(db);
const ids: string[] = [];
for (const { name, email, profile, post } of people) {
  const find = async () => (await db.select({ id: users.id }).from(users).where(eq(users.email, email)))[0]?.id;
  let id = await find();
  if (!id) {
    await auth.api.signUpEmail({ body: { name, email, password: PASSWORD, isAdult: true } });
    id = (await find())!;
    await ownProfile(db, id);
    await db.update(profiles).set(profile).where(eq(profiles.userId, id));
    await db.insert(posts).values({ ...post, authorId: id });
  }
  ids.push(id);
}
const [leila, noor, priya] = ids;
const [already] = await db.select().from(follows).where(and(eq(follows.followerId, leila!), eq(follows.followeeId, noor!)));
if (!already) await db.insert(follows).values({ followerId: leila!, followeeId: noor! });
const [career] = await db.select().from(experiences).where(eq(experiences.userId, leila!)).limit(1);
if (!career) {
  await db.insert(experiences).values([
    { userId: leila!, kind: "work", title: "Revenue operations accountant", organization: "Souk Online", startMonth: "2023-03", description: "Marketplace payouts, refunds and month-end close for four storefronts." },
    { userId: leila!, kind: "work", title: "Accountant", organization: "Creek Trading", startMonth: "2019-09", endMonth: "2023-02" },
    { userId: leila!, kind: "education", title: "Bachelor of Accounting", organization: "Gulf Business School", startMonth: "2015-09", endMonth: "2019-06" },
  ]);
  await db.insert(skills).values(["Reconciliation", "Month-end close"].map((name) => ({ userId: leila!, name }))).onConflictDoNothing();
}
// Leila also checks reports, first jobs and companies.
await db.insert(moderators).values({ userId: leila!, scope: "global" }).onConflictDoNothing();
const [company] = await db.insert(companies).values({
  slug: "harbour-books", name: "Harbour Books", industry: "Accounting", location: "Dubai, UAE", website: "https://example.com",
  about: "An invented accounting firm for local work.", verification: "verified",
}).onConflictDoNothing().returning();
if (company) {
  await db.insert(companyStaff).values({ companyId: company.id, userId: priya!, role: "owner" });
  await db.insert(jobs).values({
    companyId: company.id, postedBy: priya!, title: "Junior accountant", location: "Dubai, UAE", workMode: "hybrid",
    description: "Reconcile marketplace payouts and help close the books each month.\n\nThis job is invented.",
    payMin: 7000, payMax: 9000, payCurrency: "AED", payPeriod: "month", state: "open", publishedAt: new Date(),
  });
}
await pool.end();
console.log(`Ready: ${people.map((p) => p.email).join(", ")}. The password is in apps/api/src/seed.ts.`);
