import { expect } from "chai";
import { network } from "hardhat";
import { byScore } from "../../.claude/scripts/ledger.mjs";
import { close, claimTree, logins, unitsByLogin } from "./fixture.js";

const { ethers } = await network.create();
const TOTAL = BigInt(close.total_units); // 19500 units: 19.5 points

async function setup(cap = 10n ** 12n) {
  const signers = await ethers.getSigners();
  const [owner, other] = signers;
  const walletOf = {};
  logins.forEach((n, k) => (walletOf[n] = signers[3 + k].address));
  const bySigner = (n) => signers.find((s) => s.address === walletOf[n]);
  const ledger = await ethers.deployContract("Ledger", [owner.address]);
  const points = await ethers.deployContract("Points", [owner.address, await ledger.getAddress()]);
  const token = await ethers.deployContract("MockToken");
  const payout = await ethers.deployContract("Payout", [owner.address, await token.getAddress(), await points.getAddress(), cap]);
  await ledger.closeMonth(close.yyyymm, close.root, close.total_units, close.lines);
  const tree = claimTree(ethers, close.yyyymm, walletOf);
  await points.setClaimRoot(close.yyyymm, tree.root);
  await token.mint(owner.address, 10n ** 12n);
  await token.approve(await payout.getAddress(), 10n ** 12n);
  return { ledger, points, token, payout, owner, other, tree, bySigner, signers };
}
const args = (tree, n) => [close.yyyymm, tree.people[n].account, tree.people[n].units, tree.people[n].proof];

describe("Payout", () => {
  it("replays the ledger.mjs fixture month: each payout equals the script's figure, to the unit", async () => {
    // $19,500.00 in cents: every share is a whole number of cents, so the script's rounding and
    // the contract's floor cannot differ and the two must agree exactly.
    const amount = 1950000n;
    const { payout, token, tree, bySigner } = await setup();
    await payout.fund(close.yyyymm, amount);
    const script = byScore(Number(amount) / 100, unitsByLogin); // dollars, as the script prints them
    let sum = 0n;
    for (const n of logins) {
      const before = await token.balanceOf(tree.people[n].account);
      await payout.connect(bySigner(n)).claim(...args(tree, n));
      const got = (await token.balanceOf(tree.people[n].account)) - before;
      expect(got, n).to.equal(BigInt(Math.round(script[n] * 100)));
      expect(got, n).to.equal((amount * BigInt(unitsByLogin[n])) / TOTAL);
      sum += got;
    }
    expect(sum).to.equal(amount);
    expect(await token.balanceOf(await payout.getAddress())).to.equal(0n);
  });

  it("with a remainder the contract rounds DOWN and the script rounds to NEAREST: never more than 1 apart, and the contract never owes more than it holds", async () => {
    const amount = 100000n; // $1,000.00
    const { payout, token, tree, bySigner } = await setup();
    await payout.fund(close.yyyymm, amount);
    const script = byScore(Number(amount) / 100, unitsByLogin);
    let sum = 0n;
    let scriptSum = 0n;
    let differing = 0;
    for (const n of logins) {
      const before = await token.balanceOf(tree.people[n].account);
      await payout.connect(bySigner(n)).claim(...args(tree, n));
      const got = (await token.balanceOf(tree.people[n].account)) - before;
      const want = BigInt(Math.round(script[n] * 100));
      expect(want - got === 0n || want - got === 1n, `${n}: script ${want}, contract ${got}`).to.equal(true);
      if (got !== want) differing++;
      sum += got;
      scriptSum += want;
    }
    expect(differing).to.be.greaterThan(0); // the divergence is real: report it, do not hide it
    expect(scriptSum).to.equal(amount + 1n); // the script's own figures add up to one cent too many
    expect(sum <= amount).to.equal(true);
    expect(await token.balanceOf(await payout.getAddress())).to.equal(amount - sum); // the dust stays
  });

  it("shareOf is floor(funded * units / total) for every fixture contributor", async () => {
    const { payout } = await setup();
    await payout.fund(close.yyyymm, 777777n);
    for (const n of logins)
      expect(await payout.shareOf(close.yyyymm, unitsByLogin[n])).to.equal((777777n * BigInt(unitsByLogin[n])) / TOTAL);
  });

  it("a month is funded once, by the owner, only when it has a claim root", async () => {
    const { payout, ledger, other } = await setup();
    await expect(payout.connect(other).fund(close.yyyymm, 1n)).to.be.revertedWithCustomError(payout, "NotOwner");
    await expect(payout.fund(close.yyyymm, 0n)).to.be.revertedWithCustomError(payout, "ZeroAmount");
    await expect(payout.fund(202612, 1n)).to.be.revertedWithCustomError(payout, "NoClaimRoot");
    await ledger.closeMonth(202612, ethers.id("r"), 1, 1); // closed, but no claim root
    await expect(payout.fund(202612, 1n)).to.be.revertedWithCustomError(payout, "NoClaimRoot");
    await expect(payout.fund(close.yyyymm, 1000n)).to.emit(payout, "Funded").withArgs(close.yyyymm, 1000n);
    await expect(payout.fund(close.yyyymm, 1000n)).to.be.revertedWithCustomError(payout, "AlreadyFunded");
  });

  it("no double claim, and nothing before the month is funded", async () => {
    const { payout, tree, bySigner } = await setup();
    await expect(payout.connect(bySigner("sam")).claim(...args(tree, "sam"))).to.be.revertedWithCustomError(payout, "NotFunded");
    await payout.fund(close.yyyymm, 1950000n);
    await payout.connect(bySigner("sam")).claim(...args(tree, "sam"));
    await expect(payout.connect(bySigner("sam")).claim(...args(tree, "sam"))).to.be.revertedWithCustomError(payout, "AlreadyClaimed");
    expect(await payout.paidOut(close.yyyymm)).to.equal(650000n);
    expect(await payout.paidUnits(close.yyyymm)).to.equal(6500n);
  });

  it("refuses a wrong amount, a wrong proof and someone who is not the account", async () => {
    const { payout, tree, bySigner, other } = await setup();
    await payout.fund(close.yyyymm, 1950000n);
    const sam = bySigner("sam");
    const [m, acct, units, proof] = args(tree, "sam");
    await expect(payout.connect(sam).claim(m, acct, units + 1n, proof)).to.be.revertedWithCustomError(payout, "BadProof");
    await expect(payout.connect(sam).claim(m, acct, units, tree.people.yasin.proof)).to.be.revertedWithCustomError(payout, "BadProof");
    await expect(payout.connect(other).claim(m, acct, units, proof)).to.be.revertedWithCustomError(payout, "NotHolder");
  });

  it("a payout too small to pay one unit reverts instead of burning the claim", async () => {
    const { payout, tree, bySigner } = await setup();
    await payout.fund(close.yyyymm, 10n); // 10 * 333 / 19500 = 0
    await expect(payout.connect(bySigner("b")).claim(...args(tree, "b"))).to.be.revertedWithCustomError(payout, "NothingToPay");
    expect(await payout.claimed(close.yyyymm, tree.people.b.account)).to.equal(false);
  });

  it("the deposit cap bounds funding; only the owner moves it", async () => {
    const { payout, other } = await setup(5000n);
    await expect(payout.fund(close.yyyymm, 5001n)).to.be.revertedWithCustomError(payout, "CapExceeded");
    await expect(payout.connect(other).setCap(10n ** 9n)).to.be.revertedWithCustomError(payout, "NotOwner");
    await expect(payout.setCap(6000n)).to.emit(payout, "CapChanged").withArgs(5000n, 6000n);
    await payout.fund(close.yyyymm, 5001n);
    expect(await payout.held()).to.equal(5001n);
  });

  it("pause stops funding and claims; unpause restores them", async () => {
    const { payout, tree, bySigner, other } = await setup();
    await expect(payout.connect(other).pause()).to.be.revertedWithCustomError(payout, "NotOwner");
    await payout.pause();
    await expect(payout.fund(close.yyyymm, 1000n)).to.be.revertedWithCustomError(payout, "IsPaused");
    await payout.unpause();
    await payout.fund(close.yyyymm, 1950000n);
    await payout.pause();
    await expect(payout.connect(bySigner("sam")).claim(...args(tree, "sam"))).to.be.revertedWithCustomError(payout, "IsPaused");
    await payout.unpause();
    await payout.connect(bySigner("sam")).claim(...args(tree, "sam"));
  });

  it("a rebound wallet is paid to the new holder, and the old wallet is refused", async () => {
    const { payout, points, token, tree, bySigner, signers } = await setup();
    const fresh = signers[15];
    await points.rebind(tree.people.lina.account, fresh.address);
    await payout.fund(close.yyyymm, 1950000n);
    await expect(payout.connect(bySigner("lina")).claim(...args(tree, "lina"))).to.be.revertedWithCustomError(payout, "NotHolder");
    await payout.connect(fresh).claim(...args(tree, "lina"));
    expect(await token.balanceOf(fresh.address)).to.equal(400000n);
    await expect(payout.connect(fresh).claim(...args(tree, "lina"))).to.be.revertedWithCustomError(payout, "AlreadyClaimed");
  });

  it("a token that reports failure reverts the claim and leaves it claimable", async () => {
    const { payout, token, tree, bySigner } = await setup();
    await payout.fund(close.yyyymm, 1950000n);
    await token.setFail(true);
    await expect(payout.connect(bySigner("sam")).claim(...args(tree, "sam"))).to.be.revertedWithCustomError(payout, "TransferFailed");
    await token.setFail(false);
    await payout.connect(bySigner("sam")).claim(...args(tree, "sam"));
    expect(await token.balanceOf(tree.people.sam.account)).to.equal(650000n);
  });

  it("units claimed can never pass the month's total, even if the claim tree says more", async () => {
    const { payout, ledger, points, token, signers } = await setup();
    const w = { x: signers[15].address, y: signers[16].address };
    const t = claimTree(ethers, 202601, w, { x: 15000, y: 15000 });
    await ledger.closeMonth(202601, ethers.id("r"), 20000, 2);
    await points.setClaimRoot(202601, t.root);
    await payout.fund(202601, 20000n);
    await payout.connect(signers[15]).claim(202601, w.x, 15000, t.people.x.proof);
    await expect(payout.connect(signers[16]).claim(202601, w.y, 15000, t.people.y.proof)).to.be.revertedWithCustomError(payout, "ExceedsMonthTotal");
    expect(await token.balanceOf(w.x)).to.equal(15000n);
  });

  it("ownership moves in two steps; the constructor refuses bad arguments; nothing is payable", async () => {
    const { payout, token, points, owner, other, signers } = await setup();
    await payout.transferOwnership(signers[15].address);
    await expect(payout.connect(other).acceptOwnership()).to.be.revertedWithCustomError(payout, "NotPendingOwner");
    await payout.connect(signers[15]).acceptOwnership();
    await expect(payout.setCap(1n)).to.be.revertedWithCustomError(payout, "NotOwner");
    const t = await token.getAddress();
    const p = await points.getAddress();
    await expect(ethers.deployContract("Payout", [ethers.ZeroAddress, t, p, 1n])).to.be.revertedWithCustomError(payout, "ZeroAddress");
    await expect(ethers.deployContract("Payout", [owner.address, ethers.ZeroAddress, p, 1n])).to.be.revertedWithCustomError(payout, "ZeroAddress");
    await expect(ethers.deployContract("Payout", [owner.address, t, ethers.ZeroAddress, 1n])).to.be.revertedWithCustomError(payout, "ZeroAddress");
    await expect(ethers.deployContract("Payout", [owner.address, other.address, p, 1n])).to.be.revertedWithCustomError(payout, "NotAContract");
    await expect(owner.sendTransaction({ to: await payout.getAddress(), value: 1n })).to.be.revert(ethers);
  });
});
