import { Link, Outlet, createFileRoute, useNavigate, useRouterState } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { Archive, ArrowLeft, GraduationCap, LayoutDashboard, LogOut, Users } from "lucide-react";
import { useEffect } from "react";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar";
import { useStaffAccess } from "@/hooks/useIsStaff";
import { useSession } from "@/hooks/useSession";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/admin")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Administration Console — CyberVisionaries Institute" },
      {
        name: "description",
        content:
          "Administrator-only console for account management and capstone evidence preservation.",
      },
      { property: "og:title", content: "Administration Console — CyberVisionaries Institute" },
      {
        property: "og:description",
        content:
          "Administrator-only console for account management and capstone evidence preservation.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: AdminLayout,
});

const sections = [
  { to: "/admin", label: "Overview", icon: LayoutDashboard, exact: true },
  { to: "/admin/users", label: "User Management", icon: Users, exact: false },
  { to: "/admin/evidence-archive", label: "Evidence Archive", icon: Archive, exact: false },
] as const;

function AdminLayout() {
  const navigate = useNavigate();
  const { session, loading } = useSession();
  const { status, isAdmin } = useStaffAccess();
  const path = useRouterState({ select: (s) => s.location.pathname });

  useEffect(() => {
    if (!loading && !session)
      void navigate({ to: "/auth", search: { redirect: path }, replace: true });
  }, [loading, session, navigate, path]);

  if (loading || !session || status === "loading") {
    return (
      <div
        className="atmosphere grid min-h-screen place-items-center bg-background p-6 text-sm text-muted-foreground"
        role="status"
      >
        Checking administrator access…
      </div>
    );
  }
  if (!isAdmin) {
    return (
      <div className="atmosphere grid min-h-screen place-items-center bg-background p-6">
        <div className="max-w-md rounded-xl border border-border bg-surface/80 p-6 text-center">
          <h1 className="font-display text-xl text-foreground">Administrators only</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            This account does not have administrator access, so the Administration Console is not
            available.
          </p>
          <Link
            to="/"
            className="mt-4 inline-flex min-h-11 items-center gap-2 rounded-md border border-border px-4 text-sm text-foreground hover:border-primary/60"
          >
            <ArrowLeft className="size-4" aria-hidden="true" /> Back to the main portal
          </Link>
        </div>
      </div>
    );
  }

  return (
    <SidebarProvider>
      <div className="atmosphere flex min-h-screen w-full bg-background">
        <AdminSidebar path={path} />
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-20 flex min-h-14 items-center gap-3 border-b border-border/60 bg-background/90 px-3 backdrop-blur-md sm:px-5">
            <SidebarTrigger aria-label="Show or hide the administration menu" />
            <p className="min-w-0 truncate text-sm tracking-[0.18em] text-muted-foreground uppercase">
              <span className="text-foreground">CVI</span> Administration Console
            </p>
            <span className="ml-auto hidden max-w-[40%] truncate text-xs text-muted-foreground sm:block">
              {session.user.email}
            </span>
          </header>
          <main className="min-w-0 flex-1">
            <Outlet />
          </main>
        </div>
      </div>
    </SidebarProvider>
  );
}

function AdminSidebar({ path }: { path: string }) {
  const { state, isMobile, setOpenMobile } = useSidebar();
  const collapsed = state === "collapsed" && !isMobile;
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const close = () => setOpenMobile(false);

  async function signOut() {
    await queryClient.cancelQueries();
    queryClient.clear();
    await supabase.auth.signOut();
    await navigate({ to: "/auth", replace: true });
  }

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <div className="px-2 py-2">
          <p className="font-display text-sm font-semibold tracking-[0.24em] text-foreground uppercase">
            CVI
          </p>
          {!collapsed && (
            <p className="text-xs tracking-[0.16em] text-muted-foreground uppercase">
              Administration
            </p>
          )}
        </div>
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupLabel>Console</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              {sections.map((s) => {
                const active = s.exact
                  ? path === s.to || path === `${s.to}/`
                  : path.startsWith(s.to);
                return (
                  <SidebarMenuItem key={s.to}>
                    <SidebarMenuButton asChild isActive={active} tooltip={s.label}>
                      <Link to={s.to} onClick={close} aria-current={active ? "page" : undefined}>
                        <s.icon className="size-4" aria-hidden="true" />
                        <span>{s.label}</span>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                );
              })}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
      <SidebarFooter>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton asChild tooltip="Back to main portal">
              <Link to="/" onClick={close}>
                <ArrowLeft className="size-4" aria-hidden="true" />
                <span>Back to main portal</span>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
          <SidebarMenuItem>
            <SidebarMenuButton asChild tooltip="Instructor Console">
              <Link to="/instructor" onClick={close}>
                <GraduationCap className="size-4" aria-hidden="true" />
                <span>Instructor Console</span>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
          <SidebarMenuItem>
            <SidebarMenuButton tooltip="Sign out" onClick={() => void signOut()}>
              <LogOut className="size-4" aria-hidden="true" />
              <span>Sign out</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
    </Sidebar>
  );
}
