// Pool and NeedsFund share one base (Treasury); the same cases run against both.
import { expect } from "chai";
import { network } from "hardhat";

const { ethers } = await network.create();

for (const name of ["Pool", "NeedsFund"]) {
  describe(name, () => {
    async function setup() {
      const [owner, donor, other, next] = await ethers.getSigners();
      const token = await ethers.deployContract("MockToken");
      const fund = await ethers.deployContract(name, [owner.address, await token.getAddress(), 1000n]);
      await token.mint(donor.address, 5000n);
      await token.connect(donor).approve(await fund.getAddress(), 5000n);
      return { token, fund, owner, donor, other, next };
    }

    it("holds the asset set at deploy and the cap it was given", async () => {
      const { token, fund, owner } = await setup();
      expect(await fund.token()).to.equal(await token.getAddress());
      expect(await fund.cap()).to.equal(1000n);
      expect(await fund.owner()).to.equal(owner.address);
      expect(await fund.held()).to.equal(0n);
    });

    it("anyone can deposit up to the cap, and the deposit is refused above it", async () => {
      const { fund, token, donor } = await setup();
      await expect(fund.connect(donor).deposit(600n)).to.emit(fund, "Deposited").withArgs(donor.address, 600n);
      await fund.connect(donor).deposit(400n); // exactly the cap
      expect(await fund.held()).to.equal(1000n);
      await expect(fund.connect(donor).deposit(1n)).to.be.revertedWithCustomError(fund, "CapExceeded");
      expect(await token.balanceOf(await fund.getAddress())).to.equal(1000n);
      await expect(fund.connect(donor).deposit(0n)).to.be.revertedWithCustomError(fund, "ZeroAmount");
    });

    it("only the owner raises (or sets) the cap, and a raised cap lets more in", async () => {
      const { fund, donor, other } = await setup();
      await fund.connect(donor).deposit(1000n);
      await expect(fund.connect(other).setCap(5000n)).to.be.revertedWithCustomError(fund, "NotOwner");
      await expect(fund.setCap(3000n)).to.emit(fund, "CapChanged").withArgs(1000n, 3000n);
      await fund.connect(donor).deposit(2000n);
      expect(await fund.held()).to.equal(3000n);
    });

    it("only the owner spends", async () => {
      const { fund, token, donor, other, owner } = await setup();
      await fund.connect(donor).deposit(800n);
      await expect(fund.connect(other).spend(other.address, 1n)).to.be.revertedWithCustomError(fund, "NotOwner");
      await expect(fund.connect(donor).spend(donor.address, 1n)).to.be.revertedWithCustomError(fund, "NotOwner");
      await expect(fund.spend(other.address, 300n)).to.emit(fund, "Spent").withArgs(other.address, 300n);
      expect(await token.balanceOf(other.address)).to.equal(300n);
      expect(await fund.held()).to.equal(500n);
      await expect(fund.spend(other.address, 501n)).to.be.revertedWithCustomError(fund, "TransferFailed");
      await expect(fund.spend(ethers.ZeroAddress, 1n)).to.be.revertedWithCustomError(fund, "ZeroAddress");
      await expect(fund.spend(owner.address, 0n)).to.be.revertedWithCustomError(fund, "ZeroAmount");
    });

    it("spending more than it holds reverts and changes nothing", async () => {
      const { fund, donor, other } = await setup();
      await fund.connect(donor).deposit(100n);
      await expect(fund.spend(other.address, 101n)).to.be.revert(ethers);
      expect(await fund.held()).to.equal(100n);
    });

    it("pause stops deposits and spends; the cap and ownership still work", async () => {
      const { fund, donor, other } = await setup();
      await fund.connect(donor).deposit(100n);
      await expect(fund.connect(other).pause()).to.be.revertedWithCustomError(fund, "NotOwner");
      await fund.pause();
      await expect(fund.connect(donor).deposit(1n)).to.be.revertedWithCustomError(fund, "IsPaused");
      await expect(fund.spend(other.address, 1n)).to.be.revertedWithCustomError(fund, "IsPaused");
      await fund.setCap(10n);
      await fund.unpause();
      await fund.spend(other.address, 1n);
    });

    it("a token that reports failure reverts the deposit and the spend", async () => {
      const { fund, token, donor, other } = await setup();
      await fund.connect(donor).deposit(100n);
      await token.setFail(true);
      await expect(fund.connect(donor).deposit(1n)).to.be.revertedWithCustomError(fund, "TransferFailed");
      await expect(fund.spend(other.address, 1n)).to.be.revertedWithCustomError(fund, "TransferFailed");
    });

    it("ownership moves in two steps; the constructor refuses bad arguments; nothing is payable", async () => {
      const { fund, token, owner, other, next } = await setup();
      await fund.transferOwnership(next.address);
      await expect(fund.connect(other).acceptOwnership()).to.be.revertedWithCustomError(fund, "NotPendingOwner");
      await fund.connect(next).acceptOwnership();
      await expect(fund.setCap(1n)).to.be.revertedWithCustomError(fund, "NotOwner");
      await fund.connect(next).setCap(1n);
      const t = await token.getAddress();
      await expect(ethers.deployContract(name, [ethers.ZeroAddress, t, 1n])).to.be.revertedWithCustomError(fund, "ZeroAddress");
      await expect(ethers.deployContract(name, [owner.address, ethers.ZeroAddress, 1n])).to.be.revertedWithCustomError(fund, "ZeroAddress");
      await expect(ethers.deployContract(name, [owner.address, other.address, 1n])).to.be.revertedWithCustomError(fund, "NotAContract");
      await expect(owner.sendTransaction({ to: await fund.getAddress(), value: 1n })).to.be.revert(ethers);
    });
  });
}
