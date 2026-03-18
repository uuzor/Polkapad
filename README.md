# PolkaPad 🚀

**Meme Perp Launchpad on BSC** — launch a meme token with a bonding curve sale *and* a
perpetual futures market in a single transaction.

---

## Architecture Diagram

```
╔══════════════════════════════════════════════════════════════════════════════╗
║                           PolkaPad System                                   ║
╠══════════════════════════════════════════════════════════════════════════════╣
║                                                                              ║
║  ┌─────────────────────────────────────────────────────────────────────┐    ║
║  │                        TokenFactory.sol                             │    ║
║  │  createToken()              ← legacy plain ERC-20 launch            │    ║
║  │  createMemeWithPerp()       ← new: ERC-20 + BondingCurve + Perp     │    ║
║  └───────┬──────────────────────────────────────┬───────────────────────┘   ║
║          │ deploys                               │ calls createMarket()      ║
║          ▼                                       ▼                           ║
║  ┌──────────────┐  ┌────────────────┐   ┌──────────────────────────────┐    ║
║  │  Token.sol   │  │ BondingCurve   │   │    PerpMarketFactory.sol     │    ║
║  │  (ERC-20)    │  │ .sol           │   │  Clones library (EIP-1167)   │    ║
║  │              │  │ linear price   │   │  createMarket(token,side)    │    ║
║  │  totalSupply │  │ BNB payments   │   └──────────┬──────────┬────────┘    ║
║  │  → BondCurve │  │ feeBps → tsy   │              │          │             ║
║  └──────────────┘  └───────┬────────┘              │ clone    │ clone       ║
║                            │ funds LP               ▼          ▼             ║
║                            ▼                 ┌──────────┐ ┌──────────┐      ║
║                   ┌─────────────────┐        │PerpMarket│ │PerpMarket│      ║
║                   │LiquidityMigrator│        │ (BTC-side│ │ (ETH-side│      ║
║                   │ .sol            │        │  clone)  │ │  clone)  │      ║
║                   │ PancakeSwap v2  │        └────┬─────┘ └────┬─────┘      ║
║                   └─────────────────┘             │             │            ║
║                                                   │ debit/credit│            ║
║                                         ┌─────────▼──┐  ┌──────▼─────────┐ ║
║                                         │Collateral  │  │Collateral      │ ║
║                                         │VaultBTC    │  │VaultETH        │ ║
║                                         │(WBTC)      │  │(WETH)          │ ║
║                                         └────────────┘  └────────────────┘ ║
║                                                                              ║
║  ┌──────────────────────────────────────────────────────────────────────┐   ║
║  │                     Chainlink Price Feeds                            │   ║
║  │    BTC/USD AggregatorV3          ETH/USD AggregatorV3                │   ║
║  │    (mark price for liquidation & PnL on each PerpMarket clone)       │   ║
║  └──────────────────────────────────────────────────────────────────────┘   ║
╚══════════════════════════════════════════════════════════════════════════════╝
```

---

## Perp Mechanics

| Parameter | Value |
|-----------|-------|
| Max leverage | 20x |
| Auto-liquidation threshold | -40 % of initial collateral |
| Auto take-profit threshold | +100 % of initial collateral |
| Funding interval | Every 1 hour |
| Price oracle | Chainlink AggregatorV3 (stale if > 1 h) |
| BTC-side collateral | WBTC |
| ETH-side collateral | WETH |

### Risk Flow

```
Open Position
|
+-- collateral locked in vault via debitCollateral()
|
+-- every hour: funding rate settled (longs/shorts balanced)
|
+-- PnL = collateral x leverage x (markPrice - entryPrice) / entryPrice
|         (negated for shorts)
|
+-- loss >= 40 % of collateral  ->  anyone can call liquidate()
|                                   remaining collateral returned to trader
|
+-- profit >= 100 % of collateral -> anyone can call triggerTakeProfit()
                                     full payout (2x collateral) returned
```

---

## Contracts

| Contract | Description |
|----------|-------------|
| `Token.sol` | Standard ERC-20 with Ownable |
| `BondingCurve.sol` | Linear bonding curve — BNB in, tokens out, fee to treasury |
| `LiquidityMigrator.sol` | Migrates raised BNB + remaining tokens to PancakeSwap LP |
| `TokenFactory.sol` | Creates tokens; `createMemeWithPerp` deploys full stack |
| `CollateralVaultBTC.sol` | WBTC collateral vault with MARKET_ROLE access control |
| `CollateralVaultETH.sol` | WETH collateral vault with MARKET_ROLE access control |
| `PerpMarket.sol` | Clone template — positions, PnL, liquidation, take-profit, funding |
| `PerpMarketFactory.sol` | Deploys EIP-1167 clones; maps token to market |

---

## Repository Structure

```
polkapad/
├── contracts/
│   ├── Token.sol
│   ├── BondingCurve.sol
│   ├── LiquidityMigrator.sol
│   ├── TokenFactory.sol          <- modified: createMemeWithPerp()
│   ├── CollateralVaultBTC.sol    <- NEW
│   ├── CollateralVaultETH.sol    <- NEW
│   ├── PerpMarket.sol            <- NEW (clone template)
│   └── PerpMarketFactory.sol     <- NEW (Clones factory)
├── scripts/
│   └── deploy.ts                 <- full deployment script
├── backend/
│   └── src/index.ts              <- Express API (perp routes)
├── frontend/
│   ├── pages/
│   │   ├── index.tsx             <- PolkaPad landing page
│   │   ├── launch.tsx            <- meme + perp launch form
│   │   └── perps/
│   │       ├── btc.tsx           <- BTC-side perps UI
│   │       └── eth.tsx           <- ETH-side perps UI
│   └── components/
│       └── PerpTradeUI.tsx       <- reusable perp trading panel
├── hardhat.config.ts
└── package.json
```

---

## Quick Start

### 1. Install dependencies

```bash
npm install
```

### 2. Configure environment

```bash
cp .env.example .env
# Fill in:
#   PRIVATE_KEY=
#   WBTC_ADDRESS=
#   WETH_ADDRESS=
#   TREASURY_ADDRESS=
#   PANCAKE_ROUTER=
#   CL_BTC_USD_FEED=
#   CL_ETH_USD_FEED=
#   BSCSCAN_API_KEY=
```

BSC Testnet Chainlink feeds:
- BTC/USD: `0x5741306c21795FdCBb9b265Ea0255F499DFe515`
- ETH/USD: `0x143db3CEEfbdfe5631aDD3E50f7614B6ba708BA7`

### 3. Compile contracts

```bash
npm run build
```

### 4. Deploy (testnet)

```bash
npm run deploy:testnet
```

### 5. Run backend

```bash
cd backend && npm install && npm run dev
```

### 6. Run frontend

```bash
cd frontend && npm install && npm run dev
# Open http://localhost:3000
```

---

## Backend API Reference

| Method | Route | Description |
|--------|-------|-------------|
| GET | `/health` | Liveness probe |
| GET | `/projects` | List all launched tokens |
| POST | `/launch` | Legacy token launch (stub) |
| POST | `/create-perp` | Launch meme + bonding curve + perp market |
| GET | `/markets/btc-side` | List BTC-collateral markets |
| GET | `/markets/eth-side` | List ETH-collateral markets |
| GET | `/markets/:token` | Market info for a token |
| GET | `/positions/:trader` | All positions for a wallet |
| GET | `/positions/:trader/open` | Open positions for a wallet |
| POST | `/positions/open` | Open a new perp position |
| POST | `/positions/close` | Close a position |
| POST | `/positions/liquidate` | Trigger liquidation (anyone) |
| POST | `/positions/take-profit` | Trigger auto take-profit (anyone) |
| GET | `/price/btc` | Latest BTC/USD price |
| GET | `/price/eth` | Latest ETH/USD price |

---

## Security Considerations

- All collateral mutations go through `SafeERC20` to guard against non-standard tokens.
- `ReentrancyGuard` on all external state-changing vault functions.
- `AccessControl` (MARKET_ROLE) prevents unauthorised contracts from touching vault funds.
- `Initializable` on `PerpMarket` prevents re-initialisation of clones.
- Chainlink price staleness check (1-hour maximum age).
- Leverage capped at 20x on-chain.
- Treasury fee capped at 10 % on-chain.

---

## Tech Stack

- Chain: BSC (EVM)
- Contracts: Solidity 0.8.24 + OpenZeppelin 5.x + Chainlink
- Tooling: Hardhat + TypeScript
- Backend: Node.js + TypeScript (Express)
- Frontend: Next.js + React + TypeScript

---

## License

MIT
