/** Where the person is in the Kun app (kun#449): pure, so the talk core can use it without the database. */

/** What the person has selected. Every value is a slug the talk contract checked. */
export interface Place {
  dept?: string;
  repo?: string;
  sub?: string;
  block?: string;
}

/** The line that tells the brain where the person is, narrowest first. */
export function whereLine(p: Place): string {
  const parts = [p.block && `the ${p.block} block`, p.sub && `the ${p.sub} sub-department`, p.repo && `the ${p.repo} repo`, p.dept && `the ${p.dept} department`].filter(Boolean);
  return parts.length
    ? `(Private context, never to be said aloud.) The person has selected ${parts.join(", in ")}. Take "here", "this" and "it" to mean the narrowest of these, without saying it back to them. Answer from that level first; go wider (repo, department, the whole company) when the question is about something wider or the narrow level has nothing.`
    : "";
}
