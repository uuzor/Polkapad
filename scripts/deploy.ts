/**
 * PolkaPad — Full Deployment Script
 *
 * Deploy order:
 *   1. PerpMarket      (implementation / template — never called directly)
 *   2. PerpMarketFactory
 *   3. TokenFactory    (transfer PerpMarketFactory ownership to it)
 *   4. LiquidityMigrator
 *
 * NOTE: CollateralVaultBTC/ETH are kept in the contracts folder for advanced
 * manual WBTC/WETH perp trading but are NOT part of the core launch flow.
 * The core flow uses native BNB inside PerpMarket.
 *
 * Environment variables (.env):
 *   PRIVATE_KEY        — deployer wallet
 *   TREASURY_ADDRESS   — receives platform fees (defaults to deployer)
 *   PANCAKE_ROUTER     — PancakeSwap v2 router
 *   LP_RECIPIENT       — LP token recipient (default = burn address)
 *   CL_BTC_USD_FEED    — Chainlink BTC/USD aggregator
 *   CL_ETH_USD_FEED    — Chainlink ETH/USD aggregator
 *
 * BSC Testnet Chainlink feeds:
 *   BTC/USD  0x5741306c21795FdCBb9b265Ea0255F499DFe515
 *   ETH/USD  0x143db3CEEfbdfe5631aDD3E50f7614B6ba708BA7
 */

import { ethers } from "hardhat";

function envOr(key: string, fallback: string): string {
  return process.env[key] || fallback;
}

async function main() {
  const [deployer] = await ethers.getSigners();
  const network    = await ethers.provider.getNetwork();

  console.log("\n══════════════════════════════════════════════════════");
  console.log("  PolkaPad — Deployment");
  console.log("══════════════════════════════════════════════════════");
  console.log("Deployer :", deployer.address);
  console.log("Network  :", network.name, `(chainId ${network.chainId})`);
  console.log("Balance  :", ethers.formatEther(
    await ethers.provider.getBalance(deployer.address)
  ), "BNB\n");

  // ── Config ──────────────────────────────────────────────────────────────
  const TREASURY  = envOr("TREASURY_ADDRESS",  deployer.address);
  const ROUTER    = envOr("PANCAKE_ROUTER",     "0x0000000000000000000000000000000000000001");
  const LP_RECV   = envOr("LP_RECIPIENT",       "0x000000000000000000000000000000000000dEaD");
  const FEED_BTC  = envOr("CL_BTC_USD_FEED",   "0x5741306c21795FdCBb9b265Ea0255F499DFe515");
  const FEED_ETH  = envOr("CL_ETH_USD_FEED",   "0x143db3CEEfbdfe5631aDD3E50f7614B6ba708BA7");

  console.log("Treasury    :", TREASURY);
  console.log("Feed BTC/USD:", FEED_BTC);
  console.log("Feed ETH/USD:", FEED_ETH, "\n");

  // ── 1. PerpMarket implementation ────────────────────────────────────────
  console.log("1/4  Deploying PerpMarket template …");
  const PerpMarketCF = await ethers.getContractFactory("PerpMarket");
  const perpImpl     = await PerpMarketCF.deploy();
  await perpImpl.waitForDeployment();
  const perpImplAddr = await perpImpl.getAddress();
  console.log("     PerpMarket (impl) :", perpImplAddr);

  // ── 2. PerpMarketFactory ────────────────────────────────────────────────
  console.log("2/4  Deploying PerpMarketFactory …");
  const PMFactoryCF      = await ethers.getContractFactory("PerpMarketFactory");
  const perpMarketFactory = await PMFactoryCF.deploy(
    perpImplAddr,
    FEED_BTC,
    FEED_ETH,
    TREASURY,
    deployer.address   // owner — will be transferred to TokenFactory below
  );
  await perpMarketFactory.waitForDeployment();
  const pmfAddr = await perpMarketFactory.getAddress();
  console.log("     PerpMarketFactory :", pmfAddr);

  // ── 3. TokenFactory ─────────────────────────────────────────────────────
  console.log("3/4  Deploying TokenFactory …");
  const TokenFactoryCF = await ethers.getContractFactory("TokenFactory");
  const tokenFactory    = await TokenFactoryCF.deploy();
  await tokenFactory.waitForDeployment();
  const tfAddr = await tokenFactory.getAddress();
  console.log("     TokenFactory      :", tfAddr);

  // Wire: transfer PerpMarketFactory ownership → TokenFactory
  // (so that TokenFactory can call perpMarketFactory.createMarket)
  console.log("     Transferring PerpMarketFactory ownership → TokenFactory …");
  await (await perpMarketFactory.transferOwnership(tfAddr)).wait();

  // Wire: set perpFactory on TokenFactory
  console.log("     Setting perpFactory reference on TokenFactory …");
  await (await tokenFactory.setPerpFactory(pmfAddr)).wait();

  // ── 4. LiquidityMigrator ────────────────────────────────────────────────
  console.log("4/4  Deploying LiquidityMigrator …");
  const MigratorCF = await ethers.getContractFactory("LiquidityMigrator");
  const migrator    = await MigratorCF.deploy(deployer.address, ROUTER, LP_RECV);
  await migrator.waitForDeployment();
  const migAddr = await migrator.getAddress();
  console.log("     LiquidityMigrator :", migAddr);

  // ── Summary ─────────────────────────────────────────────────────────────
  const addresses = {
    PerpMarketImpl:    perpImplAddr,
    PerpMarketFactory: pmfAddr,
    TokenFactory:      tfAddr,
    LiquidityMigrator: migAddr,
  };

  console.log("\n══════════════════════════════════════════════════════");
  console.log("  Deployment complete");
  console.log("══════════════════════════════════════════════════════");
  console.log(addresses);

  // ── Demo: create a meme + perp in one tx ────────────────────────────────
  console.log("\n── Demo: createMemeWithPerp (BTC side, 25 % to perp, 2× leverage) ──");
  const launchTx = await tokenFactory.createMemeWithPerp(
    "PepePad",       // name
    "PEPEPAD",       // symbol
    1_000_000_000,   // 1 billion tokens
    true,            // BTC side (tracks BTC/USD price)
    TREASURY         // treasury
  );
  const rc = await launchTx.wait();

  // Parse emitted events
  const iface = tokenFactory.interface;
  for (const log of rc?.logs ?? []) {
    try {
      const parsed = iface.parseLog(log as any);
      if (parsed?.name === "MemeWithPerpCreated") {
        console.log("Token         :", parsed.args.token);
        console.log("BondingCurve  :", parsed.args.bondingCurve);
        console.log("PerpMarket    :", parsed.args.perpMarket);
        console.log("BTC Side      :", parsed.args.isBTCSide);
        console.log("Perp Ratio    :", parsed.args.perpRatioBps.toString(), "bps (25 %)");
        console.log("Auto Leverage :", parsed.args.defaultLeverage.toString(), "×");
        console.log();
        console.log("How it works:");
        console.log("  buyer.buy(100 tokens) with 1 BNB");
        console.log("  → 0.75 BNB stays in BondingCurve (seeds PancakeSwap LP at graduation)");
        console.log("  → 0.25 BNB sent to PerpMarket.openPositionFor(buyer, LONG, 2×)");
        console.log("     • Position auto-closes at +100 % profit  (BTC +50 % → position 2×)");
        console.log("     • Position auto-liquidates at −40 % loss (BTC −20 % → position 2×)");
      }
    } catch (_) {}
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
