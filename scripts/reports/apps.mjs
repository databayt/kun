// apps.mjs — what the fixer must know of each app it may change. An app that is not here is never fixed.

const APPS = {
  hogwarts: {
    what: "a Next.js 16 + Prisma school app",
    tests: "Look at the tests next to similar code in src/tests first.",
    scope: "Every database query stays scoped to its school (schoolId).",
    guard: "a school scope (schoolId) or a role check",
    people: "real schools tonight",
    fence: [],
  },
  nmbd: {
    what: "the Next.js 16 + Prisma site of a Sudanese movement: a public site, a join form (src/components/onboarding) and a members' platform (src/components/machine)",
    tests: "This test runs on vitest with jsdom: import { expect, test, vi } from \"vitest\" and use @testing-library/react for a component. The app's other tests sit beside the code and run on jest or node:test: read them to see how the code is called, and do not copy their imports.",
    scope: "A server action keeps the check of who is asking that it has, and a list of people keeps its filter (peopleFor, reachOf).",
    guard: "a check of who is asking, or a filter on which people are shown",
    people: "real volunteers",
    jest: true,
    nodeTests: ["src/components/machine/**/*.test.ts", "src/components/community/space/*.test.ts"],
    // who may see or decide what, and the reports themselves
    fence: [
      "src/components/auth/", "src/lib/roles", "src/lib/standing", "src/lib/sign-in", "src/lib/seal", "src/lib/limit", "src/lib/test-accounts",
      "src/lib/fresh-start", "src/lib/reset-code", "src/lib/audit", "/access", "/approval", "src/components/machine/members/actions",
      "src/components/report-issue/",
    ],
  },
};

export function appOf(repo) {
  if (!Object.hasOwn(APPS, repo)) throw new Error(`the fixer does not know ${repo}`);
  return APPS[repo];
}
