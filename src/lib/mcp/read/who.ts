import type { MachineAuth } from "@/lib/machine/auth";
import { UnknownToolError } from "../protocol";
import type { Principal } from "../tools";

/** The signed-in member behind a call; a bot never reaches the member-only read tools. */
export function memberOf(p: Principal): MachineAuth {
  if (p.kind !== "member") throw new UnknownToolError();
  return p.auth;
}
