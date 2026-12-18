import { createMiddleware } from "@tanstack/react-start";

/**
 * Runs before every server function. A signed-in caller whose account an administrator has deactivated is refused,
 * so a session that is still open cannot read or save through any server path. Callers with no sign-in pass through
 * unchanged, and active accounts are unaffected.
 */
export const blockDeactivatedAccounts = createMiddleware({ type: "function" }).server(
  async ({ next }) => {
    const { assertAccountActive } = await import("./account-guard.server");
    await assertAccountActive();
    return next();
  },
);
