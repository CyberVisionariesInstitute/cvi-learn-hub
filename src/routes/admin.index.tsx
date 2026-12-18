import { Link, createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Badge, Panel } from "@/components/capstone/ui";
import { listAccounts } from "@/lib/admin/admin.functions";
import { isProtected } from "@/lib/admin/types";

export const Route = createFileRoute("/admin/")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Overview — Administration Console — CyberVisionaries Institute" },
      {
        name: "description",
        content:
          "Administrator overview of accounts, cohort verification and evidence preservation.",
      },
      { property: "og:title", content: "Overview — Administration Console" },
      {
        property: "og:description",
        content:
          "Administrator overview of accounts, cohort verification and evidence preservation.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: Overview,
});

const when = (iso: string) => (iso ? `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC` : "—");

function Overview() {
  const fetchList = useServerFn(listAccounts);
  const list = useQuery({
    queryKey: ["admin-accounts"],
    queryFn: () => fetchList({}),
    retry: false,
  });
  const accounts = list.data?.accounts ?? [];
  const students = accounts.filter((a) => !isProtected(a));
  const tiles = [
    { label: "Accounts", value: list.data?.total ?? 0, note: "Everyone who can sign in" },
    {
      label: "Students, cohort unknown",
      value: students.filter((a) => a.memberships.length === 0).length,
      note: "No verified cohort membership recorded",
    },
    {
      label: "Deactivated",
      value: accounts.filter((a) => a.status === "deactivated").length,
      note: "Cannot sign in or reach records",
    },
    {
      label: "Administrators and instructors",
      value: accounts.length - students.length,
      note: "Protected accounts",
    },
    {
      label: "Cohorts",
      value: list.data?.cohorts.length ?? 0,
      note: "Created in the Evidence Archive",
    },
  ];
  return (
    <div className="mx-auto max-w-7xl space-y-6 px-5 py-8 sm:px-8">
      <header>
        <p className="text-xs tracking-[0.3em] text-primary uppercase">Administrator only</p>
        <h1 className="mt-1 font-display text-3xl text-foreground">Overview</h1>
        <p className="mt-2 max-w-3xl text-sm text-muted-foreground">
          Account management and evidence preservation in one place. Nothing on this page changes an
          account.
        </p>
      </header>
      {list.isError ? (
        <p role="alert" className="text-sm text-destructive">
          {list.error instanceof Error ? list.error.message : "The overview could not be loaded."}
        </p>
      ) : null}
      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        {tiles.map((t) => (
          <li key={t.label} className="rounded-xl border border-border bg-surface/80 p-4">
            <p className="text-xs tracking-[0.14em] text-muted-foreground uppercase">{t.label}</p>
            <p className="mt-2 font-display text-3xl text-foreground">
              {list.isLoading ? "…" : t.value}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">{t.note}</p>
          </li>
        ))}
      </ul>
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel
          title="User Management"
          description="Find an account, record a verified cohort membership, deactivate or reactivate it, or delete one archived student account."
        >
          <Link
            to="/admin/users"
            className="inline-flex min-h-11 items-center rounded-md bg-primary px-4 text-sm text-primary-foreground hover:bg-primary/90"
          >
            Open User Management
          </Link>
        </Panel>
        <Panel
          title="Evidence Archive"
          description="Completeness review, verified cohort mapping and restricted archive exports with checksums."
        >
          <Link
            to="/admin/evidence-archive"
            className="inline-flex min-h-11 items-center rounded-md border border-border px-4 text-sm text-foreground hover:border-primary/60"
          >
            Open Evidence Archive
          </Link>
        </Panel>
      </div>
      <Panel
        title="Recent account deletions"
        description="Taken from the permanent account history. These entries stay after the account is gone."
      >
        {list.data?.recentDeletions.length ? (
          <ul className="space-y-2 text-sm">
            {list.data.recentDeletions.map((d) => (
              <li key={`${d.accountId}-${d.at}`} className="flex flex-wrap items-center gap-2">
                <Badge tone={d.outcome === "deleted" ? "neutral" : "bad"}>{d.outcome}</Badge>
                <span className="text-foreground">
                  {d.name || "—"} · {d.email ?? "no email"}
                </span>
                <span className="text-xs text-muted-foreground">{when(d.at)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">No account has been deleted.</p>
        )}
      </Panel>
    </div>
  );
}
