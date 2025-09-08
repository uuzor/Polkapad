import { ethers } from "hardhat";

async function main() {
  const [deployer] = await ethers.getSigners();
  console.log("Deployer:", deployer.address);

  const TokenFactory = await ethers.getContractFactory("TokenFactory");
  const factory = await TokenFactory.deploy();
  await factory.waitForDeployment();
  console.log("TokenFactory:", await factory.getAddress());

  // Example: create a token (name, symbol, decimals, supply)
  const tx = await factory.createToken("Meme", "MEME", 18, ethers.parseUnits("1000000000", 0));
  const rc = await tx.wait();
  const ev = rc?.logs?.[0] as any;
  console.log("Create token tx receipt log 0:", ev?.address || "-");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});


