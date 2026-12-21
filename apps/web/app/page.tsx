const promises = [
  { title: "Proof of real work", body: "Turn your best answers and projects into work samples. Share one version with one employer, and take it back any time." },
  { title: "A feed you control", body: "Following is newest first. Every suggestion says why it is there. AI-written posts are labelled." },
  { title: "Hiring without scams", body: "Every employer and every poster is verified. Pay is shown. Applicant fees are banned." },
  { title: "Messages by consent", body: "Strangers send one request. Nobody can buy the right to message you." },
];

export default function Home() {
  return (
    <main className="mx-auto max-w-6xl px-6 py-10">
      <header className="flex items-center gap-3">
        <span className="font-display text-2xl font-bold tracking-tight">Relay</span>
        <nav className="ml-auto flex gap-3 text-sm font-semibold">
          <a href="/login" className="rounded-lg px-4 py-2 text-teal">Sign in</a>
          <a href="/join" className="rounded-lg bg-teal px-4 py-2 text-white">Join Relay</a>
        </nav>
      </header>
      <section className="py-20">
        <h1 className="font-display max-w-3xl text-5xl font-bold leading-tight tracking-tight">
          The professional network that shows what you can really do.
        </h1>
        <p className="mt-6 max-w-2xl text-lg text-muted">
          For every profession, in English and Arabic. Your work, your audience, your call.
        </p>
      </section>
      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {promises.map((p) => (
          <article key={p.title} className="rounded-2xl border border-line bg-white p-6">
            <h2 className="font-display text-lg font-semibold">{p.title}</h2>
            <p className="mt-2 text-sm text-muted">{p.body}</p>
          </article>
        ))}
      </section>
    </main>
  );
}
