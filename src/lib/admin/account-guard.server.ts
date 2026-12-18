/** SERVER-ONLY: asks the database, as the caller, whether the caller's account is deactivated. */
import { createClient } from "@supabase/supabase-js";
import { getRequest } from "@tanstack/react-start/server";

export const DEACTIVATED_MESSAGE =
  "This account has been deactivated. Contact your program administrator.";

/** Decides from the database answer. Sign-in problems are left to the function's own sign-in check; anything else fails closed. */
export function decideAccess(result: {
  data: unknown;
  error: { message?: string; code?: string } | null;
  status?: number;
}): "allow" | "deactivated" | "unavailable" {
  if (result.data === true) return "deactivated";
  if (result.data === false) return "allow";
  const text = `${result.error?.code ?? ""} ${result.error?.message ?? ""}`;
  if (result.status === 401 || result.status === 403 || /JWT|PGRST30[0-3]|jwt/.test(text))
    return "allow";
  return "unavailable";
}

export async function assertAccountActive(): Promise<void> {
  const header = getRequest()?.headers?.get("authorization") ?? "";
  if (!header.startsWith("Bearer ")) return;
  const token = header.slice(7);
  if (token.split(".").length !== 3) return;
  const url = process.env["SUPABASE_URL"];
  const key = process.env["SUPABASE_PUBLISHABLE_KEY"];
  if (!url || !key) return;
  const client = createClient(url, key, {
    auth: { storage: undefined, persistSession: false, autoRefreshToken: false },
    global: {
      headers: { Authorization: `Bearer ${token}` },
      fetch: (input, init) => {
        const h = new Headers(init?.headers);
        h.set("apikey", key);
        return fetch(input, { ...init, headers: h });
      },
    },
  });
  const res = await client.rpc("account_access_blocked");
  const decision = decideAccess(res);
  if (decision === "deactivated") throw new Error(DEACTIVATED_MESSAGE);
  if (decision === "unavailable")
    throw new Error(
      "Your account could not be checked just now. Nothing was saved. Try again in a moment.",
    );
}
