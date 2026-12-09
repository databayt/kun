// Re-export shim. The contributor authorization guard now lives with the rest
// of the server-side auth helpers in the auth block. Kept here so the many
// Server Actions that already import `@/lib/auth-guard` don't have to churn.
//
// See @/components/auth/auth for the guard itself and its rationale (JWT
// sessions outlive removal from the allowlist, so the check re-resolves the
// email at call time).

export { requireContributor } from "@/components/auth/auth";

import { currentContributor } from "@/components/auth/auth";
import { getProfile } from "@/lib/machine/profiles";

/**
 * A signed-in contributor whose team profile lists the marketing department.
 * Connecting a brand's social account decides who posts as the brand, so it is
 * marketing's call, not every contributor's. Fails closed: a contributor with
 * no matching profile is refused.
 */
export async function requireMarketing(): Promise<boolean> {
  const contributor = await currentContributor();
  if (!contributor) return false;
  return getProfile(contributor.id)?.departments.includes("marketing") ?? false;
}
