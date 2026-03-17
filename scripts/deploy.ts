/**
 * PolkaPad — full deployment script
 *
 * Deploy order:
 *   1. CollateralVaultBTC  (WBTC vault)
 *   2. CollateralVaultETH  (WETH vault)
 *   3. PerpMarket          (implementation / template)
 *   4. PerpMarketFactory   (clone factory)
 *   5. TokenFactory        (links to PerpMarketFactory)
 *   6. LiquidityMigrator   (PancakeSwap LP migration)
 *
 * Environment variables required (set in .env):
 *   PRIVATE_KEY       — deployer wallet
 *   WBTC_ADDRESS      — WBTC token on the target network
 *   WETH_ADDRESS      — WETH token on the target network
 *   TREASURY_ADDRESS  — receives platform fees
 *   PANCAKE_ROUTER    — PancakeSwap v2 router
 *   CL_BTC_USD_FEED   — Chainlink BTC/USD price feed
 *   CL_ETH_USD_FEED   — Chainlink ETH/USD price feed
 *
 * BSC Testnet Chainlink feeds (as of 2025):
 *   BTC/USD: 0x5741306c21795FdCBb9b265Ea0255F499DFe515
 *   ETH/USD: 0x143db3CEEfbdfe5631aDD3E50f7614B6ba708BA7
 */

import { ethers } from "hardhat";

// ─── Helpers ──────────────────────────────────────────────────────────────────

function env(key: string): string {
  const v = process.env[key];
  if (!v) throw new Error(`Missing env var: ${key}`);
  return v;
}

function envOr(key: string, fallback: string): string {
  return process.env[key] || fallback;
}

// ─── Main ─────────────────────────────────────────────────────────────────────

async function main() {
  const [deployer] = await ethers.getSigners();
  console.log("\n══════════════════════════════════════════");
  console.log("  PolkaPad Deployment");
  console.log("══════════════════════════════════════════");
  console.log("Deployer :", deployer.address);
  console.log("Network  :", (await ethers.provider.getNetwork()).name);
  console.log("Balance  :", ethers.formatEther(await ethers.provider.getBalance(deployer.address)), "BNB\n");

  // ── Read config from env ────────────────────────────────────────────────────
  const WBTC      = envOr("WBTC_ADDRESS",    "0x0000000000000000000000000000000000000001"); // mock
  const WETH      = envOr("WETH_ADDRESS",    "0x0000000000000000000000000000000000000002"); // mock
  const TREASURY  = envOr("TREASURY_ADDRESS", deployer.address);
  const ROUTER    = envOr("PANCAKE_ROUTER",  "0x0000000000000000000000000000000000000003"); // mock
  const LP_RECV   = envOr("LP_RECIPIENT",    "0x000000000000000000000000000000000000dEaD"); // burn
  const FEED_BTC  = envOr("CL_BTC_USD_FEED", "0x5741306c21795FdCBb9b265Ea0255F499DFe515");
  const FEED_ETH  = envOr("CL_ETH_USD_FEED", "0x143db3CEEfbdfe5631aDD3E50f7614B6ba708BA7");
  const FUNDING_FEE_BPS = 50; // 0.5 % funding settlement fee

  // ── 1. CollateralVaultBTC ──────────────────────────────────────────────────
  console.log("1/6  Deploying CollateralVaultBTC …");
  const VaultBTCFactory = await ethers.getContractFactory("CollateralVaultBTC");
  const vaultBTC = await VaultBTCFactory.deploy(WBTC, TREASURY, FUNDING_FEE_BPS, deployer.address);
  await vaultBTC.waitForDeployment();
  console.log("     CollateralVaultBTC :", await vaultBTC.getAddress());

  // ── 2. CollateralVaultETH ──────────────────────────────────────────────────
  console.log("2/6  Deploying CollateralVaultETH …");
  const VaultETHFactory = await ethers.getContractFactory("CollateralVaultETH");
  const vaultETH = await VaultETHFactory.deploy(WETH, TREASURY, FUNDING_FEE_BPS, deployer.address);
  await vaultETH.waitForDeployment();
  console.log("     CollateralVaultETH :", await vaultETH.getAddress());

  // ── 3. PerpMarket (implementation / template) ─────────────────────────────
  console.log("3/6  Deploying PerpMarket template …");
  const PerpMarketFactory = await ethers.getContractFactory("PerpMarket");
  const perpImpl = await PerpMarketFactory.deploy();
  await perpImpl.waitForDeployment();
  console.log("     PerpMarket (impl)  :", await perpImpl.getAddress());

  // ── 4. PerpMarketFactory ──────────────────────────────────────────────────
  console.log("4/6  Deploying PerpMarketFactory …");
  const PMFactoryFactory = await ethers.getContractFactory("PerpMarketFactory");
  const perpMarketFactory = await PMFactoryFactory.deploy(
    await perpImpl.getAddress(),
    await vaultBTC.getAddress(),
    await vaultETH.getAddress(),
    FEED_BTC,
    FEED_ETH,
    deployer.address
  );
  await perpMarketFactory.waitForDeployment();
  console.log("     PerpMarketFactory  :", await perpMarketFactory.getAddress());

  // ── 5. TokenFactory ───────────────────────────────────────────────────────
  console.log("5/6  Deploying TokenFactory …");
  const TFFactory = await ethers.getContractFactory("TokenFactory");
  const tokenFactory = await TFFactory.deploy();
  await tokenFactory.waitForDeployment();
  const tfAddr = await tokenFactory.getAddress();
  console.log("     TokenFactory       :", tfAddr);

  // Wire TokenFactory ↔ PerpMarketFactory
  // TokenFactory needs to call PerpMarketFactory.createMarket (onlyOwner),
  // so we transfer PerpMarketFactory ownership to TokenFactory.
  console.log("     Transferring PerpMarketFactory ownership → TokenFactory …");
  await (await perpMarketFactory.transferOwnership(tfAddr)).wait();

  // Set perpFactory reference on TokenFactory
  console.log("     Setting perpFactory on TokenFactory …");
  await (await tokenFactory.setPerpFactory(await perpMarketFactory.getAddress())).wait();

  // ── 6. LiquidityMigrator ──────────────────────────────────────────────────
  console.log("6/6  Deploying LiquidityMigrator …");
  const MigratorFactory = await ethers.getContractFactory("LiquidityMigrator");
  const migrator = await MigratorFactory.deploy(deployer.address, ROUTER, LP_RECV);
  await migrator.waitForDeployment();
  console.log("     LiquidityMigrator  :", await migrator.getAddress());

  // ── Summary ───────────────────────────────────────────────────────────────
  console.log("\n══════════════════════════════════════════");
  console.log("  Deployment complete — addresses");
  console.log("══════════════════════════════════════════");
  console.log({
    CollateralVaultBTC:  await vaultBTC.getAddress(),
    CollateralVaultETH:  await vaultETH.getAddress(),
    PerpMarketImpl:      await perpImpl.getAddress(),
    PerpMarketFactory:   await perpMarketFactory.getAddress(),
    TokenFactory:        tfAddr,
    LiquidityMigrator:   await migrator.getAddress(),
  });

  // ── Example: create a meme + perp ────────────────────────────────────────
  console.log("\n── Demo: createMemeWithPerp (BTC side) ──");
  const tx = await tokenFactory.createMemeWithPerp(
    "PepePad",
    "PEPEPAD",
    1_000_000_000,
    true,  // BTC side
    TREASURY
  );
  const rc = await tx.wait();
  const iface = tokenFactory.interface;
  for (const log of rc?.logs ?? []) {
    try {
      const parsed = iface.parseLog(log as any);
      if (parsed?.name === "MemeWithPerpCreated") {
        console.log("Token       :", parsed.args.token);
        console.log("BondingCurve:", parsed.args.bondingCurve);
        console.log("PerpMarket  :", parsed.args.perpMarket);
        console.log("isBTCSide   :", parsed.args.isBTCSide);
      }
    } catch (_) {}
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
