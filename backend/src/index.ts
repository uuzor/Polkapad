/**
 * PolkaPad — Backend API
 *
 * Endpoints
 * ─────────────────────────────────────────────────────────────────────────
 *  GET  /health                    → liveness probe
 *  GET  /projects                  → list all launched meme tokens
 *  POST /launch                    → legacy plain token launch (stub)
 *  POST /create-perp               → create meme + bonding curve + perp market
 *  GET  /markets/btc-side          → list all BTC-side perp markets
 *  GET  /markets/eth-side          → list all ETH-side perp markets
 *  GET  /markets/:token            → market info for a specific meme token
 *  GET  /positions/:trader         → all positions for a wallet
 *  GET  /positions/:trader/open    → only open positions
 *  POST /positions/open            → open a new perp position
 *  POST /positions/close           → close an open position
 *  POST /positions/liquidate       → trigger liquidation
 *  POST /positions/take-profit     → trigger auto take-profit
 *  GET  /price/btc                 → latest BTC/USD price (Chainlink stub)
 *  GET  /price/eth                 → latest ETH/USD price (Chainlink stub)
 * ─────────────────────────────────────────────────────────────────────────
 *
 * NOTE: This backend acts as an indexer / relay layer.
 *       All state-changing operations ultimately happen on-chain;
 *       the API surfaces pre-built transaction data or reads from the node.
 *       In production, replace stub responses with ethers.js contract calls.
 */

import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import morgan from 'morgan';

const app = express();

// ── Middleware ──────────────────────────────────────────────────────────────
app.use(cors());
app.use(express.json());
app.use(morgan('dev'));

// ── Types (simplified on-chain mirrors) ─────────────────────────────────────

interface MarketInfo {
  memeToken:     string;
  marketAddress: string;
  isBTCSide:     boolean;
  longOI:        string;
  shortOI:       string;
  createdAt:     number;
}

interface Position {
  positionId:       number;
  trader:           string;
  memeToken:        string;
  marketAddress:    string;
  direction:        'long' | 'short';
  collateralAmount: string; // in vault token base units (string to avoid JS BigInt issues)
  leverage:         number;
  entryPrice:       string;
  sizeUSD:          string;
  openedAt:         number;
  isOpen:           boolean;
  unrealisedPnL?:   string;
}

// ── In-memory stub stores (replace with DB + ethers.js in production) ───────

const markets: MarketInfo[] = [];
const positions: Position[] = [];

// ── Helpers ──────────────────────────────────────────────────────────────────

function requireFields(body: Record<string, unknown>, fields: string[]): string | null {
  for (const f of fields) {
    if (body[f] === undefined || body[f] === null || body[f] === '') {
      return f;
    }
  }
  return null;
}

// ── Routes ───────────────────────────────────────────────────────────────────

// GET /health
app.get('/health', (_req: Request, res: Response) => {
  res.json({ status: 'ok', app: 'PolkaPad', version: '0.2.0' });
});

// ── Legacy ──────────────────────────────────────────────────────────────────

// GET /projects
app.get('/projects', (_req: Request, res: Response) => {
  res.json({ projects: markets.map((m) => m.memeToken) });
});

// POST /launch  (legacy stub — plain token, no perp)
app.post('/launch', (req: Request, res: Response) => {
  const body = req.body as Record<string, unknown>;
  const missing = requireFields(body, ['name', 'symbol']);
  if (missing) return res.status(400).json({ error: `${missing} is required` }) as any;
  return res.json({ ok: true, projectId: 'stub', note: 'Use /create-perp for full launch' });
});

// ── PolkaPad: launch ─────────────────────────────────────────────────────────

/**
 * POST /create-perp
 * Body: { name, symbol, totalSupply, isBTCSide, treasury }
 *
 * In production: build & return the unsigned tx for the client to sign,
 * or have the backend relay it via a funded relayer wallet.
 */
app.post('/create-perp', async (req: Request, res: Response) => {
  const body = req.body as Record<string, unknown>;
  const missing = requireFields(body, ['name', 'symbol', 'totalSupply', 'isBTCSide', 'treasury']);
  if (missing) return res.status(400).json({ error: `${missing} is required` }) as any;

  const { name, symbol, totalSupply, isBTCSide, treasury } = body as {
    name: string;
    symbol: string;
    totalSupply: number;
    isBTCSide: boolean;
    treasury: string;
  };

  // Stub: in production call TokenFactory.createMemeWithPerp via ethers.js
  const stubTokenAddr   = `0x${'A'.repeat(40)}`;
  const stubCurveAddr   = `0x${'B'.repeat(40)}`;
  const stubMarketAddr  = `0x${'C'.repeat(40)}`;

  const market: MarketInfo = {
    memeToken:     stubTokenAddr,
    marketAddress: stubMarketAddr,
    isBTCSide:     Boolean(isBTCSide),
    longOI:        '0',
    shortOI:       '0',
    createdAt:     Math.floor(Date.now() / 1000),
  };
  markets.push(market);

  return res.status(201).json({
    ok:          true,
    token:       stubTokenAddr,
    bondingCurve: stubCurveAddr,
    perpMarket:  stubMarketAddr,
    isBTCSide:   Boolean(isBTCSide),
    note:        'Stub response — wire ethers.js for on-chain execution',
  });
});

// ── PolkaPad: markets ─────────────────────────────────────────────────────────

// GET /markets/btc-side
app.get('/markets/btc-side', (_req: Request, res: Response) => {
  res.json({ markets: markets.filter((m) => m.isBTCSide) });
});

// GET /markets/eth-side
app.get('/markets/eth-side', (_req: Request, res: Response) => {
  res.json({ markets: markets.filter((m) => !m.isBTCSide) });
});

// GET /markets/:token
app.get('/markets/:token', (req: Request, res: Response) => {
  const token = req.params.token.toLowerCase();
  const market = markets.find((m) => m.memeToken.toLowerCase() === token);
  if (!market) return res.status(404).json({ error: 'market not found' }) as any;
  return res.json({ market });
});

// ── PolkaPad: positions ───────────────────────────────────────────────────────

// GET /positions/:trader
app.get('/positions/:trader', (req: Request, res: Response) => {
  const trader = req.params.trader.toLowerCase();
  const result = positions.filter((p) => p.trader.toLowerCase() === trader);
  res.json({ positions: result });
});

// GET /positions/:trader/open
app.get('/positions/:trader/open', (req: Request, res: Response) => {
  const trader = req.params.trader.toLowerCase();
  const result = positions.filter(
    (p) => p.trader.toLowerCase() === trader && p.isOpen
  );
  res.json({ positions: result });
});

/**
 * POST /positions/open
 * Body: { trader, memeToken, isLong, collateralAmount, leverage }
 *
 * In production: build PerpMarket.openPosition calldata and return to client.
 */
app.post('/positions/open', async (req: Request, res: Response) => {
  const body = req.body as Record<string, unknown>;
  const missing = requireFields(body, ['trader', 'memeToken', 'isLong', 'collateralAmount', 'leverage']);
  if (missing) return res.status(400).json({ error: `${missing} is required` }) as any;

  const { trader, memeToken, isLong, collateralAmount, leverage } = body as {
    trader: string;
    memeToken: string;
    isLong: boolean;
    collateralAmount: string;
    leverage: number;
  };

  if (leverage < 1 || leverage > 20) {
    return res.status(400).json({ error: 'leverage must be between 1 and 20' }) as any;
  }

  const posId = positions.length;
  const pos: Position = {
    positionId:       posId,
    trader,
    memeToken,
    marketAddress:    `0x${'C'.repeat(40)}`, // stub
    direction:        isLong ? 'long' : 'short',
    collateralAmount: String(collateralAmount),
    leverage:         Number(leverage),
    entryPrice:       '60000_00000000', // stub 8-decimal Chainlink price
    sizeUSD:          String(Number(collateralAmount) * Number(leverage) * 60000),
    openedAt:         Math.floor(Date.now() / 1000),
    isOpen:           true,
  };
  positions.push(pos);

  return res.status(201).json({ ok: true, position: pos });
});

/**
 * POST /positions/close
 * Body: { trader, positionId }
 */
app.post('/positions/close', (req: Request, res: Response) => {
  const body = req.body as Record<string, unknown>;
  const missing = requireFields(body, ['trader', 'positionId']);
  if (missing) return res.status(400).json({ error: `${missing} is required` }) as any;

  const { trader, positionId } = body as { trader: string; positionId: number };
  const pos = positions.find(
    (p) => p.positionId === Number(positionId) && p.trader.toLowerCase() === trader.toLowerCase()
  );

  if (!pos)  return res.status(404).json({ error: 'position not found' }) as any;
  if (!pos.isOpen) return res.status(400).json({ error: 'position already closed' }) as any;

  pos.isOpen = false;
  return res.json({ ok: true, position: pos });
});

/**
 * POST /positions/liquidate
 * Body: { positionId }
 * Anyone can trigger; contract enforces the 40 % threshold.
 */
app.post('/positions/liquidate', (req: Request, res: Response) => {
  const body = req.body as Record<string, unknown>;
  const missing = requireFields(body, ['positionId']);
  if (missing) return res.status(400).json({ error: `${missing} is required` }) as any;

  const { positionId } = body as { positionId: number };
  const pos = positions.find((p) => p.positionId === Number(positionId));

  if (!pos)      return res.status(404).json({ error: 'position not found' }) as any;
  if (!pos.isOpen) return res.status(400).json({ error: 'position already closed' }) as any;

  // Stub: in production call PerpMarket.liquidate and check the 40 % condition
  pos.isOpen = false;
  return res.json({ ok: true, liquidated: true, position: pos });
});

/**
 * POST /positions/take-profit
 * Body: { positionId }
 * Anyone can trigger; contract enforces the 100 % threshold.
 */
app.post('/positions/take-profit', (req: Request, res: Response) => {
  const body = req.body as Record<string, unknown>;
  const missing = requireFields(body, ['positionId']);
  if (missing) return res.status(400).json({ error: `${missing} is required` }) as any;

  const { positionId } = body as { positionId: number };
  const pos = positions.find((p) => p.positionId === Number(positionId));

  if (!pos)      return res.status(404).json({ error: 'position not found' }) as any;
  if (!pos.isOpen) return res.status(400).json({ error: 'position already closed' }) as any;

  // Stub: in production call PerpMarket.triggerTakeProfit and verify 100 % PnL
  pos.isOpen = false;
  return res.json({ ok: true, takeProfitTriggered: true, position: pos });
});

// ── Price feeds (stub — wire Chainlink SDK / node in production) ─────────────

// GET /price/btc
app.get('/price/btc', (_req: Request, res: Response) => {
  // Stub: return a mock Chainlink-style price (8 decimals)
  res.json({ asset: 'BTC', priceUSD: '6000000000000', decimals: 8, updatedAt: Date.now() });
});

// GET /price/eth
app.get('/price/eth', (_req: Request, res: Response) => {
  res.json({ asset: 'ETH', priceUSD: '300000000000', decimals: 8, updatedAt: Date.now() });
});

// ── Error handler ────────────────────────────────────────────────────────────

app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
  console.error(err);
  res.status(500).json({ error: 'internal server error' });
});

// ── Start ────────────────────────────────────────────────────────────────────

const port = process.env.PORT || 4100;
app.listen(port, () => {
  console.log(`PolkaPad backend listening on :${port}`);
});
