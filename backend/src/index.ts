/**
 * PolkaPad — Backend API
 *
 * Core concept
 * ──────────────────────────────────────────────────────────────────────────
 *  When a user buys a meme token via BondingCurve.buy():
 *    • 75 % of their BNB purchases tokens (stays in curve → seeds LP)
 *    • 25 % is forwarded to PerpMarket.openPositionFor() as BNB collateral
 *      → auto-opens a LONG position for the buyer
 *
 *  The PerpMarket is also standalone — anyone can:
 *    • openPosition{value}(isLong, leverage)       — manual long or short
 *    • depositCollateral() + openPositionFromBalance() — pre-deposit flow
 *
 *  Risk rules (enforced on-chain):
 *    • Stop-loss:    auto-liquidation when loss  ≥ 40 % of collateral
 *    • Take-profit:  auto-close        when profit ≥ 100 % of collateral
 *
 *  Collateral: native BNB (no WBTC/WETH required for the core flow)
 *  "BTC Side" / "ETH Side" → which Chainlink oracle tracks PnL
 *
 * Endpoints
 * ──────────────────────────────────────────────────────────────────────────
 *  GET  /health
 *  GET  /projects
 *  POST /create-perp               Launch meme + bonding curve + perp market
 *  GET  /markets/btc-side          BTC-oracle markets
 *  GET  /markets/eth-side          ETH-oracle markets
 *  GET  /markets/:token            Market info for a token
 *  GET  /positions/:trader         All positions for a wallet
 *  GET  /positions/:trader/open    Open positions only
 *  GET  /positions/:trader/auto    Auto-opened positions (from curve buys)
 *  POST /positions/open            Open a manual position
 *  POST /positions/close           Close a position
 *  POST /positions/liquidate       Trigger liquidation (−40 % threshold)
 *  POST /positions/take-profit     Trigger take-profit (+100 % threshold)
 *  GET  /price/btc                 Latest BTC/USD price
 *  GET  /price/eth                 Latest ETH/USD price
 *  GET  /curve/:token/breakdown    BNB routing breakdown for a purchase
 */

import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import morgan from 'morgan';

const app = express();
app.use(cors());
app.use(express.json());
app.use(morgan('dev'));

// ── Types ────────────────────────────────────────────────────────────────────

interface MarketInfo {
  memeToken:      string;
  bondingCurve:   string;
  marketAddress:  string;
  isBTCSide:      boolean;
  perpRatioBps:   number;   // % routed to perp on each buy
  defaultLeverage: number;  // leverage for auto-positions
  longOI:         string;   // total long open interest (BNB wei string)
  shortOI:        string;
  createdAt:      number;
}

interface Position {
  positionId:       number;
  trader:           string;
  memeToken:        string;
  marketAddress:    string;
  direction:        'long' | 'short';
  collateralBNB:    string;   // BNB wei string
  leverage:         number;
  entryPrice:       string;   // 8-decimal Chainlink integer string
  openedAt:         number;
  isOpen:           boolean;
  autoOpened:       boolean;  // true = opened by BondingCurve.buy()
  unrealisedPnL?:   string;   // BNB wei string (positive = profit)
  liquidationPrice?: string;
  takeProfitPrice?:  string;
}

// ── In-memory stubs (replace with ethers.js + DB in production) ──────────────
const markets:   MarketInfo[] = [];
const positions: Position[]   = [];

// ── Helpers ──────────────────────────────────────────────────────────────────

function missing(body: Record<string, unknown>, fields: string[]): string | null {
  for (const f of fields) {
    if (body[f] === undefined || body[f] === null || body[f] === '') return f;
  }
  return null;
}

// ── Routes ───────────────────────────────────────────────────────────────────

// GET /health
app.get('/health', (_req: Request, res: Response) => {
  res.json({ status: 'ok', app: 'PolkaPad', version: '0.3.0' });
});

// ── Legcy ────────────────────────────────────────────────────────────────────
app.get('/projects', (_req: Request, res: Response) => {
  res.json({ projects: markets.map((m) => m.memeToken) });
});

// ── Launch ───────────────────────────────────────────────────────────────────

/**
 * POST /create-perp
 * Body: { name, symbol, totalSupply, isBTCSide, treasury }
 *
 * Creates:
 *   1. ERC-20 token
 *   2. BondingCurve (25% of each buy auto-routed to perp, 2× leverage)
 *   3. PerpMarket clone (BTC or ETH oracle)
 *
 * In production: call TokenFactory.createMemeWithPerp via ethers.js
 */
app.post('/create-perp', async (req: Request, res: Response) => {
  const body = req.body as Record<string, unknown>;
  const err  = missing(body, ['name', 'symbol', 'totalSupply', 'isBTCSide', 'treasury']);
  if (err) return res.status(400).json({ error: `${err} is required` }) as any;

  const { name, symbol, totalSupply, isBTCSide, treasury } = body as {
    name: string; symbol: string; totalSupply: number;
    isBTCSide: boolean; treasury: string;
  };

  // Stub addresses — replace with actual contract calls in production
  const tokenAddr  = `0x${'A'.repeat(40)}`;
  const curveAddr  = `0x${'B'.repeat(40)}`;
  const marketAddr = `0x${'C'.repeat(40)}`;

  const market: MarketInfo = {
    memeToken:       tokenAddr,
    bondingCurve:    curveAddr,
    marketAddress:   marketAddr,
    isBTCSide:       Boolean(isBTCSide),
    perpRatioBps:    2500,   // 25 %
    defaultLeverage: 2,
    longOI:          '0',
    shortOI:         '0',
    createdAt:       Math.floor(Date.now() / 1000),
  };
  markets.push(market);

  return res.status(201).json({
    ok:            true,
    token:         tokenAddr,
    bondingCurve:  curveAddr,
    perpMarket:    marketAddr,
    isBTCSide:     Boolean(isBTCSide),
    perpRatioBps:  2500,
    defaultLeverage: 2,
    info: {
      message:     'On each token purchase via BondingCurve.buy():',
      curvePct:    '75% of BNB buys tokens (later seeds PancakeSwap LP)',
      perpPct:     '25% of BNB auto-opens a LONG perp position for the buyer',
      stopLoss:    'Auto-liquidation at −40% of collateral',
      takeProfit:  'Auto-close at +100% of collateral',
      collateral:  'Native BNB — no WBTC/WETH needed',
    },
  });
});

// ── Markets ──────────────────────────────────────────────────────────────────

app.get('/markets/btc-side', (_req: Request, res: Response) => {
  res.json({ markets: markets.filter((m) => m.isBTCSide) });
});

app.get('/markets/eth-side', (_req: Request, res: Response) => {
  res.json({ markets: markets.filter((m) => !m.isBTCSide) });
});

app.get('/markets/:token', (req: Request, res: Response) => {
  const token  = req.params.token.toLowerCase();
  const market = markets.find((m) => m.memeToken.toLowerCase() === token);
  if (!market) return res.status(404).json({ error: 'market not found' }) as any;
  return res.json({ market });
});

// ── Bonding curve breakdown ───────────────────────────────────────────────────

/**
 * GET /curve/:token/breakdown?bnbAmount=0.1
 * Returns how a BNB purchase will be split between curve and perp.
 */
app.get('/curve/:token/breakdown', (req: Request, res: Response) => {
  const token   = req.params.token.toLowerCase();
  const bnbAmt  = parseFloat(req.query.bnbAmount as string || '0.1');
  const market  = markets.find((m) => m.memeToken.toLowerCase() === token);

  const perpRatioBps = market?.perpRatioBps ?? 2500;
  const perpBNB      = (bnbAmt * perpRatioBps) / 10_000;
  const curveBNB     = bnbAmt - perpBNB;

  res.json({
    bnbAmount:     bnbAmt,
    curvePortion:  curveBNB.toFixed(6),
    perpPortion:   perpBNB.toFixed(6),
    perpRatioBps,
    autoPosition: {
      direction:       'LONG',
      leverage:        market?.defaultLeverage ?? 2,
      collateralBNB:   perpBNB.toFixed(6),
      stopLossPct:     '-40%',
      takeProfitPct:   '+100%',
    },
  });
});

// ── Positions ────────────────────────────────────────────────────────────────

app.get('/positions/:trader', (req: Request, res: Response) => {
  const trader = req.params.trader.toLowerCase();
  res.json({ positions: positions.filter((p) => p.trader.toLowerCase() === trader) });
});

app.get('/positions/:trader/open', (req: Request, res: Response) => {
  const trader = req.params.trader.toLowerCase();
  res.json({
    positions: positions.filter(
      (p) => p.trader.toLowerCase() === trader && p.isOpen
    ),
  });
});

app.get('/positions/:trader/auto', (req: Request, res: Response) => {
  const trader = req.params.trader.toLowerCase();
  res.json({
    positions: positions.filter(
      (p) => p.trader.toLowerCase() === trader && p.autoOpened
    ),
  });
});

/**
 * POST /positions/open
 * Body: { trader, memeToken, isLong, collateralBNB, leverage }
 *
 * Manual position — user sends BNB directly to PerpMarket.openPosition().
 * collateralBNB is the BNB amount in ether units (e.g. "0.1").
 */
app.post('/positions/open', (req: Request, res: Response) => {
  const body = req.body as Record<string, unknown>;
  const err  = missing(body, ['trader', 'memeToken', 'isLong', 'collateralBNB', 'leverage']);
  if (err) return res.status(400).json({ error: `${err} is required` }) as any;

  const { trader, memeToken, isLong, collateralBNB, leverage } = body as {
    trader: string; memeToken: string; isLong: boolean;
    collateralBNB: string; leverage: number;
  };

  if (Number(leverage) < 1 || Number(leverage) > 20) {
    return res.status(400).json({ error: 'leverage must be between 1 and 20' }) as any;
  }

  const posId      = positions.length;
  const entryPrice = '6000000000000'; // stub: 60000.00000000 USD (8-decimal)

  // Estimated liquidation price: entryPrice × (1 − 40% / leverage)
  const liqMove = (60000 * 0.4) / Number(leverage);
  const liqPx   = isLong ? (60000 - liqMove) : (60000 + liqMove);
  const tpPx    = isLong ? (60000 + 60000 / Number(leverage)) : (60000 - 60000 / Number(leverage));

  const pos: Position = {
    positionId:       posId,
    trader,
    memeToken,
    marketAddress:    `0x${'C'.repeat(40)}`,
    direction:        isLong ? 'long' : 'short',
    collateralBNB:    String(collateralBNB),
    leverage:         Number(leverage),
    entryPrice,
    openedAt:         Math.floor(Date.now() / 1000),
    isOpen:           true,
    autoOpened:       false,
    liquidationPrice: String(Math.round(liqPx * 1e8)),
    takeProfitPrice:  String(Math.round(tpPx * 1e8)),
  };
  positions.push(pos);

  return res.status(201).json({
    ok: true,
    position: pos,
    riskInfo: {
      liquidationAt: `−40% of ${collateralBNB} BNB collateral`,
      takeProfitAt:  `+100% of ${collateralBNB} BNB collateral`,
      maxLoss:       `${(Number(collateralBNB) * 0.4).toFixed(6)} BNB`,
      maxProfit:     `${(Number(collateralBNB) * 1.0).toFixed(6)} BNB`,
    },
  });
});

/**
 * POST /positions/close
 * Body: { trader, positionId }
 * On-chain: PerpMarket.closePosition(positionId)
 */
app.post('/positions/close', (req: Request, res: Response) => {
  const body = req.body as Record<string, unknown>;
  const err  = missing(body, ['trader', 'positionId']);
  if (err) return res.status(400).json({ error: `${err} is required` }) as any;

  const { trader, positionId } = body as { trader: string; positionId: number };
  const pos = positions.find(
    (p) => p.positionId === Number(positionId) &&
           p.trader.toLowerCase() === trader.toLowerCase()
  );

  if (!pos)      return res.status(404).json({ error: 'position not found' }) as any;
  if (!pos.isOpen) return res.status(400).json({ error: 'already closed' }) as any;

  pos.isOpen = false;
  return res.json({ ok: true, position: pos });
});

/**
 * POST /positions/liquidate
 * Body: { positionId }
 * On-chain: PerpMarket.liquidate(positionId) — reverts if loss < 40%
 */
app.post('/positions/liquidate', (req: Request, res: Response) => {
  const body = req.body as Record<string, unknown>;
  const err  = missing(body, ['positionId']);
  if (err) return res.status(400).json({ error: `${err} is required` }) as any;

  const { positionId } = body as { positionId: number };
  const pos = positions.find((p) => p.positionId === Number(positionId));

  if (!pos)      return res.status(404).json({ error: 'position not found' }) as any;
  if (!pos.isOpen) return res.status(400).json({ error: 'already closed' }) as any;

  pos.isOpen = false;
  return res.json({
    ok:          true,
    liquidated:  true,
    position:    pos,
    note:        'On-chain: PerpMarket.liquidate() checks loss >= 40% of collateral',
  });
});

/**
 * POST /positions/take-profit
 * Body: { positionId }
 * On-chain: PerpMarket.triggerTakeProfit(positionId) — reverts if profit < 100%
 */
app.post('/positions/take-profit', (req: Request, res: Response) => {
  const body = req.body as Record<string, unknown>;
  const err  = missing(body, ['positionId']);
  if (err) return res.status(400).json({ error: `${err} is required` }) as any;

  const { positionId } = body as { positionId: number };
  const pos = positions.find((p) => p.positionId === Number(positionId));

  if (!pos)      return res.status(404).json({ error: 'position not found' }) as any;
  if (!pos.isOpen) return res.status(400).json({ error: 'already closed' }) as any;

  pos.isOpen = false;
  return res.json({
    ok:                 true,
    takeProfitTriggered: true,
    position:            pos,
    note:                'On-chain: PerpMarket.triggerTakeProfit() checks profit >= 100% of collateral',
  });
});

// ── Price feeds (stub — wire Chainlink SDK in production) ────────────────────

app.get('/price/btc', (_req: Request, res: Response) => {
  // 8-decimal Chainlink format: 60000 USD = 6000000000000
  res.json({ asset: 'BTC', priceUSD: '6000000000000', decimals: 8, updatedAt: Date.now() });
});

app.get('/price/eth', (_req: Request, res: Response) => {
  res.json({ asset: 'ETH', priceUSD: '300000000000', decimals: 8, updatedAt: Date.now() });
});

// ── Error handler ────────────────────────────────────────────────────────────

// eslint-disable-next-line @typescript-eslint/no-unused-vars
app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
  console.error(err);
  res.status(500).json({ error: 'internal server error' });
});

// ── Start ────────────────────────────────────────────────────────────────────

const port = process.env.PORT || 4100;
app.listen(port, () => {
  console.log(`\nPolkaPad backend listening on :${port}`);
  console.log('Key mechanic: BondingCurve.buy() → 75% curve + 25% → PerpMarket LONG auto-position');
});
