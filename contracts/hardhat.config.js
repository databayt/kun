// Tests run on Hardhat's in-process network only. There is no other network here on purpose:
// nothing in this folder deploys, signs or talks to a chain.
import hardhatMocha from "@nomicfoundation/hardhat-mocha";
import hardhatEthers from "@nomicfoundation/hardhat-ethers";
import hardhatEthersChaiMatchers from "@nomicfoundation/hardhat-ethers-chai-matchers";
import { defineConfig } from "hardhat/config";

export default defineConfig({
  plugins: [hardhatMocha, hardhatEthers, hardhatEthersChaiMatchers],
  paths: { sources: "./src", tests: { mocha: "./test" } },
  solidity: {
    version: "0.8.39",
    settings: { optimizer: { enabled: true, runs: 200 } },
  },
});
