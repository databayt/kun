import { expect } from "chai";
import { network } from "hardhat";
import { close, claimTree, logins, unitsByLogin } from "./fixture.js";

const { ethers } = await network.create();

async function setup() {
  const signers = await ethers.getSigners();
  const [owner, other, fresh] = signers;
  const walletOf = {};
  logins.forEach((n, k) => (walletOf[n] = signers[3 + k].address));
  const bySigner = (n) => signers.find((s) => s.address === walletOf[n]);
  const ledger = await ethers.deployContract("Ledger", [owner.address]);
  const points = await ethers.deployContract("Points", [owner.address, await ledger.getAddress()]);
  await ledger.closeMonth(close.yyyymm, close.root, close.total_units, close.lines);
  const tree = claimTree(ethers, close.yyyymm, walletOf);
  return { ledger, points, owner, other, fresh, tree, bySigner, signers };
}
const claimArgs = (tree, n) => [close.yyyymm, tree.people[n].account, tree.people[n].units, tree.people[n].proof];

describe("Points", () => {
  it("the fixture: units per person sum to the close's total", () => {
    expect(Object.values(unitsByLogin).reduce((s, u) => s + u, 0)).to.equal(Number(close.total_units));
    expect(unitsByLogin).to.deep.equal({ sam: 6500, a: 334, b: 333, c: 333, lina: 4000, yasin: 8000 });
  });

  it("a claim root needs a closed month, is set once, by the owner", async () => {
    const { points, other, tree } = await setup();
    await expect(points.connect(other).setClaimRoot(close.yyyymm, tree.root)).to.be.revertedWithCustomError(points, "NotOwner");
    await expect(points.setClaimRoot(202612, tree.root)).to.be.revertedWithCustomError(points, "MonthNotClosed");
    await expect(points.setClaimRoot(close.yyyymm, ethers.ZeroHash)).to.be.revertedWithCustomError(points, "ZeroRoot");
    await expect(points.setClaimRoot(close.yyyymm, tree.root))
      .to.emit(points, "ClaimRootSet").withArgs(close.yyyymm, tree.root, BigInt(close.total_units));
    await expect(points.setClaimRoot(close.yyyymm, ethers.id("x"))).to.be.revertedWithCustomError(points, "RootAlreadySet");
    expect(await points.monthTotal(close.yyyymm)).to.equal(BigInt(close.total_units));
  });

  it("everyone claims their own units with a proof; the supply is the month's total", async () => {
    const { points, tree, bySigner } = await setup();
    await points.setClaimRoot(close.yyyymm, tree.root);
    for (const n of logins) {
      await expect(points.connect(bySigner(n)).claim(...claimArgs(tree, n)))
        .to.emit(points, "Claimed").withArgs(close.yyyymm, tree.people[n].account, tree.people[n].account, tree.people[n].units);
      expect(await points.balanceOf(tree.people[n].account)).to.equal(tree.people[n].units);
    }
    expect(await points.totalSupply()).to.equal(BigInt(close.total_units));
    expect(await points.claimedUnits(close.yyyymm)).to.equal(BigInt(close.total_units));
  });

  it("no double claim", async () => {
    const { points, tree, bySigner } = await setup();
    await points.setClaimRoot(close.yyyymm, tree.root);
    await points.connect(bySigner("sam")).claim(...claimArgs(tree, "sam"));
    await expect(points.connect(bySigner("sam")).claim(...claimArgs(tree, "sam"))).to.be.revertedWithCustomError(points, "AlreadyClaimed");
    expect(await points.balanceOf(tree.people.sam.account)).to.equal(6500n);
  });

  it("refuses a claim before the root, a wrong amount, a wrong proof, a wrong month and a stranger", async () => {
    const { points, tree, bySigner, other } = await setup();
    await expect(points.connect(bySigner("sam")).claim(...claimArgs(tree, "sam"))).to.be.revertedWithCustomError(points, "NoClaimRoot");
    await points.setClaimRoot(close.yyyymm, tree.root);
    const sam = bySigner("sam");
    const [m, acct, units, proof] = claimArgs(tree, "sam");
    await expect(points.connect(sam).claim(m, acct, units + 1n, proof)).to.be.revertedWithCustomError(points, "BadProof");
    await expect(points.connect(sam).claim(m, acct, units, tree.people.lina.proof)).to.be.revertedWithCustomError(points, "BadProof");
    await expect(points.connect(sam).claim(m, acct, units, [])).to.be.revertedWithCustomError(points, "BadProof");
    await expect(points.connect(sam).claim(m, acct, 0, proof)).to.be.revertedWithCustomError(points, "ZeroUnits");
    await expect(points.connect(sam).claim(202612, acct, units, proof)).to.be.revertedWithCustomError(points, "NoClaimRoot");
    // someone else cannot claim for sam, even with sam's valid proof
    await expect(points.connect(other).claim(m, acct, units, proof)).to.be.revertedWithCustomError(points, "NotHolder");
    expect(await points.verifyClaim(m, acct, units, proof)).to.equal(true);
    expect(await points.verifyClaim(m, acct, units + 1n, proof)).to.equal(false);
  });

  it("claims can never exceed the Ledger total, whatever the claim tree holds", async () => {
    const { points, ledger, owner, signers } = await setup();
    // a claim tree that promises more than the month's total
    const greedy = { x: 15000, y: 15000 };
    const w = { x: signers[15].address, y: signers[16].address };
    const t = claimTree(ethers, 202601, w, greedy);
    await ledger.closeMonth(202601, ethers.id("r"), 20000, 2);
    await points.setClaimRoot(202601, t.root);
    await points.connect(signers[15]).claim(202601, w.x, 15000, t.people.x.proof);
    await expect(points.connect(signers[16]).claim(202601, w.y, 15000, t.people.y.proof)).to.be.revertedWithCustomError(points, "ExceedsMonthTotal");
  });

  it("has no way to transfer a balance", async () => {
    const { points } = await setup();
    const names = points.interface.fragments.filter((f) => f.type === "function").map((f) => f.name);
    for (const banned of ["transfer", "transferFrom", "approve", "allowance", "safeTransferFrom"])
      expect(names).to.not.include(banned);
  });

  it("rebind moves the balance, and the new wallet inherits the old one's unclaimed months", async () => {
    const { points, ledger, tree, bySigner, fresh, other, signers } = await setup();
    await points.setClaimRoot(close.yyyymm, tree.root);
    const sam = bySigner("sam");
    await points.connect(sam).claim(...claimArgs(tree, "sam"));
    // a second month sam has not claimed yet
    const w = { sam: sam.address };
    const t2 = claimTree(ethers, 202612, w, { sam: 1000 });
    await ledger.closeMonth(202612, ethers.id("dec"), 1000, 1);
    await points.setClaimRoot(202612, t2.root);

    await expect(points.connect(other).rebind(sam.address, fresh.address)).to.be.revertedWithCustomError(points, "NotOwner");
    await expect(points.rebind(sam.address, sam.address)).to.be.revertedWithCustomError(points, "SameAddress");
    await expect(points.rebind(sam.address, ethers.ZeroAddress)).to.be.revertedWithCustomError(points, "ZeroAddress");
    await expect(points.rebind(sam.address, fresh.address)).to.emit(points, "Rebound").withArgs(sam.address, fresh.address, 6500n);
    expect(await points.balanceOf(sam.address)).to.equal(0n);
    expect(await points.balanceOf(fresh.address)).to.equal(6500n);
    expect(await points.totalSupply()).to.equal(6500n);
    expect(await points.holderOf(sam.address)).to.equal(fresh.address);

    // the lost wallet can no longer claim; the new one can claim December but not November again
    await expect(points.connect(sam).claim(202612, sam.address, 1000, t2.people.sam.proof)).to.be.revertedWithCustomError(points, "NotHolder");
    await expect(points.connect(fresh).claim(...claimArgs(tree, "sam"))).to.be.revertedWithCustomError(points, "AlreadyClaimed");
    await points.connect(fresh).claim(202612, sam.address, 1000, t2.people.sam.proof);
    expect(await points.balanceOf(fresh.address)).to.equal(7500n);
    expect(await points.totalSupply()).to.equal(7500n);
    // bound once, and the target is spent: it cannot be rebound onto again or be the target again
    await expect(points.rebind(sam.address, signers[18].address)).to.be.revertedWithCustomError(points, "AlreadyRebound");
    await expect(points.rebind(signers[18].address, fresh.address)).to.be.revertedWithCustomError(points, "TargetInUse");
  });

  it("rebinding again follows the chain; a holder with a balance is not a valid target", async () => {
    const { points, tree, bySigner, signers } = await setup();
    await points.setClaimRoot(close.yyyymm, tree.root);
    const [s1, s2, s3] = [bySigner("sam"), signers[18], signers[19]];
    await points.rebind(s1.address, s2.address);
    await points.rebind(s2.address, s3.address);
    expect(await points.holderOf(s1.address)).to.equal(s3.address);
    await points.connect(s3).claim(...claimArgs(tree, "sam"));
    expect(await points.balanceOf(s3.address)).to.equal(6500n);
    await expect(points.connect(s2).claim(...claimArgs(tree, "sam"))).to.be.revertedWithCustomError(points, "NotHolder");
    // lina already holds points: moving sam onto her would merge two people
    await points.connect(bySigner("lina")).claim(...claimArgs(tree, "lina"));
    await expect(points.rebind(signers[17].address, bySigner("lina").address)).to.be.revertedWithCustomError(points, "TargetInUse");
  });

  it("pause stops claims, not owner actions; unpause restores them", async () => {
    const { points, tree, bySigner, other } = await setup();
    await points.setClaimRoot(close.yyyymm, tree.root);
    await expect(points.connect(other).pause()).to.be.revertedWithCustomError(points, "NotOwner");
    await expect(points.unpause()).to.be.revertedWithCustomError(points, "NotPaused");
    await points.pause();
    await expect(points.pause()).to.be.revertedWithCustomError(points, "IsPaused");
    await expect(points.connect(bySigner("sam")).claim(...claimArgs(tree, "sam"))).to.be.revertedWithCustomError(points, "IsPaused");
    await points.rebind(bySigner("sam").address, other.address); // still works while paused
    await points.unpause();
    await points.connect(other).claim(...claimArgs(tree, "sam"));
  });

  it("ownership moves in two steps; the constructor refuses zero addresses; nothing is payable", async () => {
    const { points, owner, other, fresh } = await setup();
    await points.transferOwnership(other.address);
    await expect(points.connect(fresh).acceptOwnership()).to.be.revertedWithCustomError(points, "NotPendingOwner");
    await points.connect(other).acceptOwnership();
    expect(await points.owner()).to.equal(other.address);
    await expect(points.pause()).to.be.revertedWithCustomError(points, "NotOwner");
    await expect(ethers.deployContract("Points", [ethers.ZeroAddress, other.address])).to.be.revertedWithCustomError(points, "ZeroAddress");
    await expect(ethers.deployContract("Points", [owner.address, ethers.ZeroAddress])).to.be.revertedWithCustomError(points, "ZeroAddress");
    await expect(owner.sendTransaction({ to: await points.getAddress(), value: 1n })).to.be.revert(ethers);
  });
});
