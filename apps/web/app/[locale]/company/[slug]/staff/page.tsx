import type { MyCompany, StaffList } from "@relay/contracts";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ActionForm } from "../../../../../components/action-form";
import { ActionButton } from "../../../../../components/forms";
import { Person } from "../../../../../components/people";
import { apiGet } from "../../../../../lib/api";
import { open, type PageProps } from "../../../../../lib/page";

type Props = PageProps<{ slug: string }>;

export async function generateMetadata(props: Props): Promise<Metadata> {
  return { title: (await open(props)).t.staff, robots: { index: false } };
}

export default async function Staff(props: Props) {
  const { t, home, params } = await open(props);
  const slug = encodeURIComponent(params.slug);
  const [staff, mine] = await Promise.all([
    apiGet<StaffList>(`/v1/companies/${slug}/staff`),
    apiGet<MyCompany[]>("/v1/me/companies"),
  ]);
  if (!staff) notFound();
  const role = mine?.find((c) => c.slug === params.slug)?.role;
  const canManage = role === "owner" || role === "admin";
  return (
    <div className="flex flex-col gap-6">
      <section className="card">
        <h1 className="text-2xl">{t.staff}</h1>
        <ul className="divide-y divide-line">
          {staff.items.map((p) => (
            <li key={p.userId} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <Person home={home} name={p.name} handle={p.handle} />
              <div className="flex flex-wrap items-center gap-3">
                {t.roles[p.role]}
                {canManage && (
                  <ActionButton
                    t={t}
                    label={t.remove}
                    method="DELETE"
                    path={`/companies/${slug}/staff/${p.userId}`}
                    question={t.confirmRemoveStaff}
                    className="min-h-11 font-semibold text-danger"
                  />
                )}
              </div>
            </li>
          ))}
        </ul>
      </section>
      {canManage && (
        <section className="card">
          <h2 className="mb-3 text-xl">{t.addStaff}</h2>
          <ActionForm
            t={t}
            action={t.add}
            method="POST"
            path={`/companies/${slug}/staff`}
            primary
            fields={[
              { name: "handle", label: t.handle, hint: t.addStaffHint, max: 40 },
              { name: "role", label: t.role, kind: "choice", options: t.roles, value: "recruiter" },
            ]}
          />
        </section>
      )}
    </div>
  );
}
