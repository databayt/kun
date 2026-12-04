import { auth } from "@/auth"

import { defineReportConfig } from "./config"

/**
 * The one file the app edits. Everything else in the report block is updated by
 * `pnpm codebase update report-issue`; this stub is yours (local edits merge).
 *
 * Env (server only, never NEXT_PUBLIC_):
 *   REPORT_SERVICE_URL  https://report.databayt.org   (the report service)
 *   REPORT_APP_ID       your app id, e.g. "hogwarts"
 *   REPORT_APP_KEY      the key whose sha256 is in the service's APPS secret
 */
export default defineReportConfig({
  // Read your session here. null = anonymous.
  // Example (Auth.js):
  //   const session = await auth()
  //   if (!session?.user) return null
  //   return { id: session.user.id, email: session.user.email ?? undefined, role: session.user.role, tenantId: session.user.schoolId }
  async getReporter() {
    const session = await auth().catch(() => null)
    const user = session?.user
    if (!user) return null
    return {
      id: user.id || undefined,
      email: user.email ?? undefined,
      role: user.role,
      name: user.name ?? undefined,
    }
  },

  // The Kun desktop app (databayt/machine#51): the bearer is the machine token, the same one every
  // /api/machine/* route takes. Imported lazily so the web dialog's path never loads the db client.
  async resolveMobileReporter(request) {
    const { authenticate, isResponse } = await import("@/lib/machine/auth")
    const auth = await authenticate(request)
    if (isResponse(auth)) return null
    return {
      id: `machine:${auth.login}`,
      name: auth.profile.name || auth.login,
      // Every machine belongs to a databayt teammate: the service files it in the team lane.
      role: "DEVELOPER",
    }
  },
})
