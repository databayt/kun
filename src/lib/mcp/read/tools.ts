// The read tools of the kun MCP that look company data up: open issues, the CRM boards, delivery. Members only.
import type { Tool } from "../tools";
import { crm } from "./crm";
import { deploys } from "./deploys";
import { openIssues } from "./issues";
import { price } from "./price";

export const READ_TOOLS: Tool[] = [openIssues(), crm(), deploys(), price];
