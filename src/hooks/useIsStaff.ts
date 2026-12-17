import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useSession } from "@/hooks/useSession";

export type StaffStatus = "loading" | "staff" | "not-staff" | "signed-out";

/**
 * Client-side staff (instructor/admin) check against user_roles.
 * UI gating only — server functions enforce access independently.
 */
export function useIsStaff(): StaffStatus {
  return useStaffAccess().status;
}

/**
 * Same check, also reporting whether the account is an administrator. Used only to decide whether to show
 * administrator-only navigation; every administrator page and server function re-checks the role itself.
 */
export function useStaffAccess(): { status: StaffStatus; isAdmin: boolean } {
  const { session, loading } = useSession();
  const [isStaff, setIsStaff] = useState<boolean | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);

  useEffect(() => {
    if (loading) return;
    if (!session?.user) {
      setIsStaff(false);
      setIsAdmin(false);
      return;
    }
    let active = true;
    void supabase
      .from("user_roles")
      .select("role")
      .eq("user_id", session.user.id)
      .then(({ data, error }) => {
        if (!active) return;
        if (error) {
          setIsStaff(false);
          setIsAdmin(false);
          return;
        }
        setIsAdmin((data ?? []).some((r) => r.role === "admin"));
        setIsStaff(
          (data ?? []).some((r) => r.role === "instructor" || r.role === "admin"),
        );
      });
    return () => {
      active = false;
    };
  }, [loading, session?.user?.id]);

  if (loading) return { status: "loading", isAdmin: false };
  if (!session?.user) return { status: "signed-out", isAdmin: false };
  if (isStaff === null) return { status: "loading", isAdmin: false };
  return { status: isStaff ? "staff" : "not-staff", isAdmin: isStaff && isAdmin };
}
