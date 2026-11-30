// The script is the reference: the root and the proofs come from ledger.mjs's own functions,
// never from a second copy of the tree in this file.
import { expect } from "chai";
import { network } from "hardhat";
import {
  buildProof,
  closeMonth,
  merkleProof,
  leafOf,
  UNIT,
  splitUnits,
} from "../../.claude/scripts/ledger.mjs";

const { ethers } = await network.create();

// Five accepted tasks closed in November 2026, one shared by three people (a split with a remainder).
const accepted = [
  {
    issue: "kun#1",
    rate: 5,
    people: ["sam"],
    closed_at: "2026-11-02T10:00:00Z",
    closed_by: "abdout",
    ref: null,
  },
  {
    issue: "kun#2",
    rate: 1,
    people: ["a", "b", "c"],
    closed_at: "2026-11-05T10:00:00Z",
    closed_by: "abdout",
    ref: null,
  },
  {
    issue: "kun#3",
    rate: 2.5,
    people: ["lina"],
    closed_at: "2026-11-09T10:00:00Z",
    closed_by: "abdout",
    ref: "abc",
  },
  {
    issue: "kun#4",
    rate: 3,
    people: ["sam", "lina"],
    closed_at: "2026-11-15T10:00:00Z",
    closed_by: "abdout",
    ref: null,
  },
  {
    issue: "kun#5",
    rate: 8,
    people: ["yasin"],
    closed_at: "2026-11-28T10:00:00Z",
    closed_by: "abdout",
    ref: null,
  },
];
const lines = buildProof(accepted, []);
const close = closeMonth(lines, "2026-11");
const ZERO = ethers.ZeroHash;

async function setup() {
  const [owner, other, next] = await ethers.getSigners();
  const ledger = await ethers.deployContract("Ledger", [owner.address]);
  return { ledger, owner, other, next };
}

describe("Ledger", () => {
  it("the script's close is what the fixture says: 5 lines, 19.5 points in whole units", () => {
    expect(close.lines).to.equal(5);
    expect(close.total_units).to.equal(String(19.5 * UNIT));
    expect(
      splitUnits(1000, ["c", "a", "b"]).reduce((s, p) => s + p.units, 0),
    ).to.equal(1000);
  });

  it("closes a month, stores the record and emits MonthClosed", async () => {
    const { ledger } = await setup();
    await expect(
      ledger.closeMonth(
        close.yyyymm,
        close.root,
        close.total_units,
        close.lines,
      ),
    )
      .to.emit(ledger, "MonthClosed")
      .withArgs(
        close.yyyymm,
        close.root,
        BigInt(close.total_units),
        close.lines,
      );
    const rec = await ledger.months(close.yyyymm);
    expect(rec.root).to.equal(close.root);
    expect(rec.totalUnits).to.equal(BigInt(close.total_units));
    expect(rec.lines).to.equal(close.lines);
    expect(await ledger.isClosed(close.yyyymm)).to.equal(true);
    expect(await ledger.isClosed(202612)).to.equal(false);
  });

  it("every proof ledger.mjs builds verifies in the contract", async () => {
    const { ledger } = await setup();
    await ledger.closeMonth(
      close.yyyymm,
      close.root,
      close.total_units,
      close.lines,
    );
    for (let k = 0; k < lines.length; k++) {
      expect(
        await ledger.verify(
          close.yyyymm,
          leafOf(lines[k]),
          merkleProof(close.leaves, k),
        ),
      ).to.equal(true);
    }
  });

  it("verifies for 1, 2, 3, 5 and 8 leaves (odd nodes carried)", async () => {
    const { ledger } = await setup();
    const many = buildProof(
      Array.from({ length: 8 }, (_, k) => ({
        issue: "kun#" + (k + 1),
        rate: k + 1,
        people: ["x"],
        closed_at: "2026-10-" + String(k + 10) + "T00:00:00Z",
        closed_by: "abdout",
        ref: null,
      })),
      [],
    );
    for (const [n, yyyymm] of [
      [1, 202601],
      [2, 202602],
      [3, 202603],
      [5, 202604],
      [8, 202605],
    ]) {
      const part = many
        .slice(0, n)
        .map((l) => ({ ...l, closed_at: "2026-10-10T00:00:00Z" }));
      const c = closeMonth(part, "2026-10");
      await ledger.closeMonth(yyyymm, c.root, c.total_units, c.lines);
      for (let k = 0; k < n; k++)
        expect(
          await ledger.verify(yyyymm, c.leaves[k], merkleProof(c.leaves, k)),
        ).to.equal(true);
    }
  });

  it("a wrong proof, a wrong leaf, a changed line or an open month is false", async () => {
    const { ledger } = await setup();
    await ledger.closeMonth(
      close.yyyymm,
      close.root,
      close.total_units,
      close.lines,
    );
    expect(
      await ledger.verify(
        close.yyyymm,
        leafOf(lines[0]),
        merkleProof(close.leaves, 1),
      ),
    ).to.equal(false);
    expect(
      await ledger.verify(close.yyyymm, ZERO, merkleProof(close.leaves, 0)),
    ).to.equal(false);
    expect(await ledger.verify(close.yyyymm, leafOf(lines[0]), [])).to.equal(
      false,
    );
    const changed = { ...lines[0], people: ["mallory"] };
    expect(
      await ledger.verify(
        close.yyyymm,
        leafOf(changed),
        merkleProof(close.leaves, 0),
      ),
    ).to.equal(false);
    expect(
      await ledger.verify(
        202612,
        leafOf(lines[0]),
        merkleProof(close.leaves, 0),
      ),
    ).to.equal(false);
  });

  it("a month closes once and never changes", async () => {
    const { ledger } = await setup();
    await ledger.closeMonth(
      close.yyyymm,
      close.root,
      close.total_units,
      close.lines,
    );
    await expect(
      ledger.closeMonth(
        close.yyyymm,
        close.root,
        close.total_units,
        close.lines,
      ),
    ).to.be.revertedWithCustomError(ledger, "AlreadyClosed");
    await expect(
      ledger.closeMonth(close.yyyymm, ethers.id("other"), 1, 1),
    ).to.be.revertedWithCustomError(ledger, "AlreadyClosed");
    expect((await ledger.months(close.yyyymm)).root).to.equal(close.root);
  });

  it("only the owner closes a month", async () => {
    const { ledger, other } = await setup();
    await expect(
      ledger
        .connect(other)
        .closeMonth(close.yyyymm, close.root, close.total_units, close.lines),
    ).to.be.revertedWithCustomError(ledger, "NotOwner");
  });

  it("a zero root and a bad month revert", async () => {
    const { ledger } = await setup();
    await expect(
      ledger.closeMonth(close.yyyymm, ZERO, 0, 0),
    ).to.be.revertedWithCustomError(ledger, "ZeroRoot");
    for (const bad of [0, 202512, 202600, 202613, 202699, 2026]) {
      await expect(
        ledger.closeMonth(bad, close.root, 1, 1),
        "month " + bad,
      ).to.be.revertedWithCustomError(ledger, "BadMonth");
    }
    await ledger.closeMonth(202601, close.root, 1, 1); // the first month is allowed
    await ledger.closeMonth(202612, close.root, 1, 1); // so is month 12
  });

  it("ownership moves in two steps, and only the offered address can take it", async () => {
    const { ledger, owner, other, next } = await setup();
    await expect(
      ledger.connect(other).transferOwnership(next.address),
    ).to.be.revertedWithCustomError(ledger, "NotOwner");
    await expect(
      ledger.transferOwnership(ethers.ZeroAddress),
    ).to.be.revertedWithCustomError(ledger, "ZeroAddress");
    await expect(ledger.transferOwnership(next.address))
      .to.emit(ledger, "OwnershipTransferStarted")
      .withArgs(owner.address, next.address);
    expect(await ledger.owner()).to.equal(owner.address); // offered, not moved
    expect(await ledger.pendingOwner()).to.equal(next.address);
    await expect(
      ledger.connect(other).acceptOwnership(),
    ).to.be.revertedWithCustomError(ledger, "NotPendingOwner");
    await ledger.closeMonth(
      close.yyyymm,
      close.root,
      close.total_units,
      close.lines,
    ); // the old owner still works
    await expect(ledger.connect(next).acceptOwnership())
      .to.emit(ledger, "OwnershipTransferred")
      .withArgs(owner.address, next.address);
    expect(await ledger.owner()).to.equal(next.address);
    expect(await ledger.pendingOwner()).to.equal(ethers.ZeroAddress);
    await expect(
      ledger.closeMonth(202612, close.root, 1, 1),
    ).to.be.revertedWithCustomError(ledger, "NotOwner");
    await ledger.connect(next).closeMonth(202612, close.root, 1, 1);
  });

  it("the constructor refuses a zero owner", async () => {
    await expect(
      ethers.deployContract("Ledger", [ethers.ZeroAddress]),
    ).to.be.revertedWithCustomError(
      await ethers.getContractFactory("Ledger"),
      "ZeroAddress",
    );
  });

  it("sent value is refused: no receive, no fallback, nothing payable", async () => {
    const { ledger, owner } = await setup();
    const to = await ledger.getAddress();
    await expect(owner.sendTransaction({ to, value: 1n })).to.be.revert(ethers);
    await expect(
      owner.sendTransaction({ to, value: 0n, data: "0x12345678" }),
    ).to.be.revert(ethers);
    await expect(
      owner.sendTransaction({ to, value: 1n, data: "0x12345678" }),
    ).to.be.revert(ethers);
    await expect(
      ledger.closeMonth(close.yyyymm, close.root, 1, 1, { value: 1n }),
    ).to.be.revert(ethers);
    expect(await ethers.provider.getBalance(to)).to.equal(0n);
  });
});
