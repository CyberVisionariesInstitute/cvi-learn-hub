import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Badge, Btn, Panel, inputClass } from "@/components/capstone/ui";
import { AccountDetailView } from "@/components/admin/AccountDetailView";
import { CohortManagement } from "@/components/admin/CohortManagement";
import { listAccounts, setCohortMembership } from "@/lib/admin/admin.functions";
import { createArchiveCohort } from "@/lib/archive/archive.functions";
import {
  UNKNOWN_COHORT,
  cohortSummary,
  filterDirectory,
  isProtected,
  roleSummary,
  type AccountStatus,
  type DirectoryAccount,
} from "@/lib/admin/types";

interface Search {
  account?: string;
  q?: string;
  role?: "student" | "staff";
  status?: AccountStatus;
  cohort?: string;
}
type Patch = { [K in keyof Search]?: Search[K] | undefined };
const text = (v: unknown, max: number) =>
  typeof v === "string" && v.length > 0 && v.length <= max ? v : undefined;

export const Route = createFileRoute("/admin/users")({
  ssr: false,
  validateSearch: (s: Record<string, unknown>): Search => {
    const out: Search = {};
    const account = text(s["account"], 36);
    if (account && /^[0-9a-f-]{36}$/i.test(account)) out.account = account;
    const q = text(s["q"], 120);
    if (q) out.q = q;
    if (s["role"] === "student" || s["role"] === "staff") out.role = s["role"];
    if (s["status"] === "active" || s["status"] === "deactivated") out.status = s["status"];
    const cohort = text(s["cohort"], 40);
    if (cohort) out.cohort = cohort;
    return out;
  },
  head: () => ({
    meta: [
      { title: "User Management — Administration Console — CyberVisionaries Institute" },
      {
        name: "description",
        content:
          "Administrator-only account directory: roles, status, verified cohort membership and evidence counts.",
      },
      { property: "og:title", content: "User Management — Administration Console" },
      {
        property: "og:description",
        content:
          "Administrator-only account directory with verified cohort membership and evidence counts.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: UserManagement,
});

function UserManagement() {
  const qc = useQueryClient();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const fetchList = useServerFn(listAccounts);
  const create = useServerFn(createArchiveCohort);
  const assign = useServerFn(setCohortMembership);
  const refreshCohorts = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ["admin-accounts"] }),
      qc.invalidateQueries({ queryKey: ["admin-account"] }),
      qc.invalidateQueries({ queryKey: ["evidence-archive"] }),
    ]);
  };
  const createMutation = useMutation({ mutationFn: create, onSuccess: refreshCohorts });
  const assignMutation = useMutation({ mutationFn: assign, onSuccess: refreshCohorts });
  const list = useQuery({
    queryKey: ["admin-accounts"],
    queryFn: () => fetchList({}),
    retry: false,
  });
  const set = (patch: Patch) =>
    void navigate({ to: ".", search: (prev) => clean({ ...prev, ...patch }), replace: true });

  if (search.account) {
    return (
      <AccountDetailView
        userId={search.account}
        cohorts={list.data?.cohorts}
        onBack={() =>
          void navigate({ to: ".", search: (prev) => clean({ ...prev, account: undefined }) })
        }
      />
    );
  }

  const accounts = list.data?.accounts ?? [];
  const shown = filterDirectory(accounts, {
    q: search.q ?? "",
    role: search.role ?? "",
    status: search.status ?? "",
    cohort: search.cohort ?? "",
  });
  const open = (id: string) =>
    void navigate({ to: ".", search: (prev) => ({ ...prev, account: id }) });

  return (
    <div className="mx-auto max-w-7xl space-y-6 px-5 py-8 sm:px-8">
      <header>
        <p className="text-xs tracking-[0.3em] text-primary uppercase">
          Administrator only · Restricted
        </p>
        <h1 className="mt-1 font-display text-3xl text-foreground">User Management</h1>
        <p className="mt-2 max-w-4xl text-sm text-muted-foreground">
          Every account that can sign in, with its roles, status, verified cohort membership and how
          many records it holds. Counts only — no evidence content is shown here. Cohort is shown
          only where an administrator has recorded and verified it; it is never guessed from a name,
          an email address or an archive link.
        </p>
      </header>

      {list.isError ? (
        <p role="alert" className="text-sm text-destructive">
          {list.error instanceof Error ? list.error.message : "The directory could not be loaded."}
        </p>
      ) : null}

      <CohortManagement
        cohorts={list.data?.cohorts ?? []}
        accounts={accounts}
        ready={list.isSuccess && !list.isFetching}
        actions={{
          create: async (input) => { await createMutation.mutateAsync({ data: input }); },
          assign: async (input) => { await assignMutation.mutateAsync({ data: input }); },
        }}
      />

      <Panel
        title="Accounts"
        description={
          list.data
            ? `${shown.length} of ${accounts.length} shown${list.data.total > accounts.length ? ` (the first ${accounts.length} of ${list.data.total} accounts are listed)` : ""}.`
            : "Loading…"
        }
        id="accounts"
      >
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="block text-sm">
            <span className="text-xs tracking-[0.14em] text-muted-foreground uppercase">
              Search name, email or ID
            </span>
            <input
              className={`${inputClass} mt-1`}
              value={search.q ?? ""}
              onChange={(e) => set({ q: e.target.value || undefined })}
              placeholder="Type to search"
            />
          </label>
          <label className="block text-sm">
            <span className="text-xs tracking-[0.14em] text-muted-foreground uppercase">Role</span>
            <select
              className={`${inputClass} mt-1`}
              value={search.role ?? ""}
              onChange={(e) => set({ role: (e.target.value || undefined) as Search["role"] })}
            >
              <option value="">All roles</option>
              <option value="student">Students</option>
              <option value="staff">Administrators and instructors</option>
            </select>
          </label>
          <label className="block text-sm">
            <span className="text-xs tracking-[0.14em] text-muted-foreground uppercase">
              Status
            </span>
            <select
              className={`${inputClass} mt-1`}
              value={search.status ?? ""}
              onChange={(e) => set({ status: (e.target.value || undefined) as Search["status"] })}
            >
              <option value="">Any status</option>
              <option value="active">Active</option>
              <option value="deactivated">Deactivated</option>
            </select>
          </label>
          <label className="block text-sm">
            <span className="text-xs tracking-[0.14em] text-muted-foreground uppercase">
              Verified cohort
            </span>
            <select
              className={`${inputClass} mt-1`}
              value={search.cohort ?? ""}
              onChange={(e) => set({ cohort: e.target.value || undefined })}
            >
              <option value="">Any cohort</option>
              <option value={UNKNOWN_COHORT}>Unknown (not verified)</option>
              {(list.data?.cohorts ?? []).map((c) => (
                <option key={c.code} value={c.code}>
                  {c.title}
                </option>
              ))}
            </select>
          </label>
        </div>

        {list.isLoading ? (
          <p className="mt-4 text-sm text-muted-foreground" role="status">
            Loading accounts…
          </p>
        ) : null}
        {list.data && shown.length === 0 ? (
          <p className="mt-4 text-sm text-muted-foreground">No account matches these filters.</p>
        ) : null}

        {/* Phones and narrow screens: one card per account. */}
        <ul className="mt-4 space-y-3 md:hidden">
          {shown.map((a) => (
            <li key={a.id} className="rounded-lg border border-border p-3">
              <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
                <div className="min-w-0">
                  <p className="truncate text-sm text-foreground">{a.name || "No name recorded"}</p>
                  <p className="truncate text-xs text-muted-foreground">{a.email ?? "no email"}</p>
                </div>
                <Btn onClick={() => open(a.id)}>Open</Btn>
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                <Tags a={a} />
              </div>
              <p className="mt-2 text-xs text-muted-foreground">
                Cohort: {cohortSummary(a.memberships, list.data?.cohorts)}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">{recordLine(a)}</p>
            </li>
          ))}
        </ul>

        <div className="mt-4 hidden overflow-x-auto md:block">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-border">
                {[
                  "Account",
                  "Role and status",
                  "Verified cohort",
                  "Week 11",
                  "Week 12",
                  "PKI",
                  "Archive links",
                  "",
                ].map((h) => (
                  <th
                    key={h}
                    scope="col"
                    className="py-2 pr-3 text-xs font-normal tracking-[0.14em] text-muted-foreground uppercase"
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {shown.map((a) => (
                <tr key={a.id} className="border-b border-border/60 align-top">
                  <td className="max-w-[16rem] py-2 pr-3">
                    <p className="truncate text-foreground">{a.name || "No name recorded"}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {a.email ?? "no email"}
                    </p>
                  </td>
                  <td className="py-2 pr-3">
                    <div className="flex flex-wrap gap-1.5">
                      <Tags a={a} />
                    </div>
                  </td>
                  <td className="py-2 pr-3 text-xs text-muted-foreground">
                    {cohortSummary(a.memberships, list.data?.cohorts)}
                  </td>
                  <td className="py-2 pr-3 text-xs text-muted-foreground">
                    {a.w11Attempts} attempt(s)
                    <br />
                    {a.w11Evidence} evidence
                  </td>
                  <td className="py-2 pr-3 text-xs text-muted-foreground">
                    {a.w12Attempts} attempt(s)
                  </td>
                  <td className="py-2 pr-3 text-xs text-muted-foreground">
                    {a.pkiAssignments} assignment(s){a.pkiActive ? ", active" : ""}
                    <br />
                    {a.pkiEvidence} evidence · {a.pkiSubmissions} submission(s)
                  </td>
                  <td className="py-2 pr-3 text-xs text-muted-foreground">{a.archiveLinks}</td>
                  <td className="py-2 text-right">
                    <Btn onClick={() => open(a.id)}>
                      Open<span className="sr-only"> {a.email ?? a.id}</span>
                    </Btn>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}

function clean(s: Patch): Search {
  const out: Search = {};
  if (s.account) out.account = s.account;
  if (s.q) out.q = s.q;
  if (s.role) out.role = s.role;
  if (s.status) out.status = s.status;
  if (s.cohort) out.cohort = s.cohort;
  return out;
}

const recordLine = (a: DirectoryAccount) =>
  `Week 11: ${a.w11Attempts} attempt(s), ${a.w11Evidence} evidence · Week 12: ${a.w12Attempts} attempt(s) · PKI: ${a.pkiAssignments} assignment(s), ${a.pkiEvidence} evidence, ${a.pkiSubmissions} submission(s) · Archive links: ${a.archiveLinks}`;

function Tags({ a }: { a: DirectoryAccount }) {
  return (
    <>
      <Badge tone={isProtected(a) ? "info" : "neutral"}>{roleSummary(a.roles)}</Badge>
      <Badge tone={a.status === "deactivated" ? "bad" : "good"}>
        {a.status === "deactivated" ? "Deactivated" : "Active"}
      </Badge>
      {a.status === "deactivated" && !a.signinBlocked ? (
        <Badge tone="warn">Sign-in not blocked</Badge>
      ) : null}
      {a.status === "active" && a.signinBlocked ? <Badge tone="warn">Sign-in blocked</Badge> : null}
      {!isProtected(a) && a.memberships.length === 0 ? (
        <Badge tone="warn">Cohort unknown</Badge>
      ) : null}
    </>
  );
}
