// Shared by the Points, Payout and Treasury tests. Not a test file: no describe here.
// The month is Ledger.js's own: five tasks closed in November 2026, one shared by three people
// (a split with a remainder). Everything numeric comes from ledger.mjs's own functions.
import crypto from "node:crypto";
import {
  buildProof,
  closeMonth,
  merkleProof,
  merkleRoot,
  splitUnits,
} from "../../.claude/scripts/ledger.mjs";

const accepted = [
  { issue: "kun#1", rate: 5, people: ["sam"], closed_at: "2026-11-02T10:00:00Z", closed_by: "abdout", ref: null },
  { issue: "kun#2", rate: 1, people: ["a", "b", "c"], closed_at: "2026-11-05T10:00:00Z", closed_by: "abdout", ref: null },
  { issue: "kun#3", rate: 2.5, people: ["lina"], closed_at: "2026-11-09T10:00:00Z", closed_by: "abdout", ref: "abc" },
  { issue: "kun#4", rate: 3, people: ["sam", "lina"], closed_at: "2026-11-15T10:00:00Z", closed_by: "abdout", ref: null },
  { issue: "kun#5", rate: 8, people: ["yasin"], closed_at: "2026-11-28T10:00:00Z", closed_by: "abdout", ref: null },
];

export const lines = buildProof(accepted, []);
export const close = closeMonth(lines, "2026-11");

// Units per login, exactly as the script splits them. The sum is the close's total_units.
export const unitsByLogin = {};
for (const l of lines)
  for (const p of splitUnits(l.cu_units, l.people)) unitsByLogin[p.login] = (unitsByLogin[p.login] ?? 0) + p.units;
export const logins = Object.keys(unitsByLogin).sort();

// The claim leaf the contracts use: sha256(0x00 || uint32 month || address || uint256 units).
export function claimLeaf(ethers, yyyymm, address, units) {
  const packed = ethers.getBytes(ethers.solidityPacked(["uint32", "address", "uint256"], [yyyymm, address, units]));
  return "0x" + crypto.createHash("sha256").update(Buffer.concat([Buffer.from([0]), packed])).digest("hex");
}

// walletOf: login -> address. Returns the root, and each login's leaf, units and proof.
export function claimTree(ethers, yyyymm, walletOf, units = unitsByLogin) {
  const names = Object.keys(units).sort();
  const leaves = names.map((n) => claimLeaf(ethers, yyyymm, walletOf[n], units[n]));
  const out = { root: merkleRoot(leaves), people: {} };
  names.forEach((n, k) => {
    out.people[n] = { account: walletOf[n], units: BigInt(units[n]), proof: merkleProof(leaves, k) };
  });
  return out;
}
