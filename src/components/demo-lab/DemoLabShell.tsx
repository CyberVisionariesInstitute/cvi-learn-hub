import { Link, useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { LogOut } from "lucide-react";
import type { ReactNode } from "react";
import { supabase } from "@/integrations/supabase/client";
import { cn } from "@/lib/utils";
import { useStaffAccess } from "@/hooks/useIsStaff";

interface DemoLabShellProps {
  children: ReactNode;
  /** Program theme scope class, e.g. "program-cyberfoundations". */
  themeClass?: string;
  /** Hidden chrome for full-screen presentation. */
  bare?: boolean;
}

const nav = [
  { to: "/", label: "Demo Lab" },
  { to: "/cyberfoundations", label: "CyberFoundations" },
  { to: "/pki", label: "PKI" },
];

export function DemoLabShell({ children, themeClass, bare }: DemoLabShellProps) {
  const { status: staff, isAdmin } = useStaffAccess();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  async function signOut() {
    await queryClient.cancelQueries();
    queryClient.clear();
    await supabase.auth.signOut();
    await navigate({ to: "/auth", replace: true });
  }
  return (
    <div className={cn("atmosphere min-h-screen bg-background", themeClass)}>
      {!bare && (
        <header className="border-b border-border/60 backdrop-blur-md">
          <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-8 gap-y-3 px-5 py-4 sm:px-8">
            <Link
              to="/"
              className="group flex items-baseline gap-3"
              aria-label="CVI Demo Lab home"
            >
              <span className="font-display text-base font-semibold tracking-[0.24em] text-foreground uppercase">
                CVI
              </span>
              <span className="text-sm tracking-[0.18em] text-muted-foreground uppercase">
                Demo Lab
              </span>
            </Link>
            <nav aria-label="Primary" className="flex flex-wrap items-center gap-1">
              {nav.map((item) => (
                <Link
                  key={item.to}
                  to={item.to}
                  activeOptions={{ exact: item.to === "/" }}
                  activeProps={{
                    className: "text-foreground border-primary/70 bg-primary/10",
                  }}
                  inactiveProps={{ className: "text-muted-foreground border-transparent" }}
                  className="rounded-md border px-3 py-2 text-sm transition-colors hover:text-foreground"
                >
                  {item.label}
                </Link>
              ))}
            </nav>
            {staff === "staff" ? (
              <div className="ml-auto flex flex-wrap items-center gap-2">
                {isAdmin ? (
                  <Link
                    to="/admin/evidence-archive"
                    activeProps={{ className: "border-primary/70 text-foreground" }}
                    inactiveProps={{ className: "border-border text-muted-foreground" }}
                    className="rounded-md border px-3 py-2 text-xs tracking-[0.16em] uppercase transition-colors hover:border-primary/60 hover:text-foreground"
                  >
                    Evidence Archive
                  </Link>
                ) : null}
                <Link
                  to="/instructor"
                  className="rounded-md border border-border px-3 py-2 text-xs tracking-[0.16em] text-muted-foreground uppercase transition-colors hover:border-primary/60 hover:text-foreground"
                >
                  Instructor Console
                </Link>
                <button
                  type="button"
                  onClick={() => void signOut()}
                  className="inline-flex items-center gap-2 rounded-md border border-border px-3 py-2 text-xs tracking-[0.16em] text-muted-foreground uppercase transition-colors hover:border-primary/60 hover:text-foreground"
                >
                  <LogOut className="size-4" aria-hidden="true" />
                  Sign out
                </button>
              </div>
            ) : null}
          </div>
        </header>
      )}
      <main>{children}</main>
      {!bare && (
        <footer className="border-t border-border/60 px-5 py-8 sm:px-8">
          <div className="mx-auto flex max-w-7xl flex-wrap gap-x-6 gap-y-2 text-xs text-muted-foreground">
            <span>CyberVisionaries Institute — CVI Demo Lab</span>
            <span>
              Interactive teaching environment. Simulated infrastructure values only.
            </span>
          </div>
        </footer>
      )}
    </div>
  );
}
