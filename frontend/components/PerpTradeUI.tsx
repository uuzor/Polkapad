/**
 * PolkaPad — PerpTradeUI component
 * Reusable perp trading panel used by both BTC-side and ETH-side pages.
 *
 * Props:
 *   side       — 'btc' | 'eth'
 *   markets    — list of market objects from the API
 *   collateral — symbol string: 'WBTC' | 'WETH'
 */

import React, { useState } from 'react';

const API_BASE = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4100';

export interface MarketInfo {
  memeToken:     string;
  marketAddress: string;
  isBTCSide:     boolean;
  longOI:        string;
  shortOI:       string;
  createdAt:     number;
}

export interface Position {
  positionId:       number;
  trader:           string;
  memeToken:        string;
  marketAddress:    string;
  direction:        'long' | 'short';
  collateralAmount: string;
  leverage:         number;
  entryPrice:       string;
  sizeUSD:          string;
  openedAt:         number;
  isOpen:           boolean;
  unrealisedPnL?:   string;
}

interface Props {
  side:       'btc' | 'eth';
  markets:    MarketInfo[];
  collateral: string; // 'WBTC' | 'WETH'
}

export default function PerpTradeUI({ side, markets, collateral }: Props) {
  // ── Form state ──────────────────────────────────────────────────────────
  const [selectedMarket, setSelectedMarket] = useState<string>(markets[0]?.memeToken ?? '');
  const [isLong,         setIsLong]         = useState(true);
  const [leverage,       setLeverage]       = useState(5);
  const [collAmt,        setCollAmt]        = useState('');
  const [trader,         setTrader]         = useState('');

  // ── Positions state ─────────────────────────────────────────────────────
  const [positions,   setPositions]   = useState<Position[]>([]);
  const [posLoading,  setPosLoading]  = useState(false);

  // ── UI state ────────────────────────────────────────────────────────────
  const [txLoading,  setTxLoading]  = useState(false);
  const [txMsg,      setTxMsg]      = useState('');
  const [txError,    setTxError]    = useState('');

  // ── Fetch positions for a wallet ─────────────────────────────────────────
  async function loadPositions() {
    if (!trader) { setTxError('Enter a wallet address first.'); return; }
    setPosLoading(true);
    setTxError('');
    try {
      const res = await fetch(`${API_BASE}/positions/${trader}/open`);
      const data = await res.json();
      setPositions(data.positions ?? []);
    } catch {
      setTxError('Failed to load positions.');
    } finally {
      setPosLoading(false);
    }
  }

  // ── Open position ─────────────────────────────────────────────────────────
  async function openPosition() {
    if (!trader || !selectedMarket || !collAmt) {
      setTxError('Fill in wallet, market, and collateral amount.');
      return;
    }
    setTxLoading(true);
    setTxMsg('');
    setTxError('');
    try {
      const res = await fetch(`${API_BASE}/positions/open`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          trader,
          memeToken: selectedMarket,
          isLong,
          collateralAmount: collAmt,
          leverage,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setTxMsg(`Position #${data.position.positionId} opened (${data.position.direction.toUpperCase()})`);
      await loadPositions();
    } catch (err: unknown) {
      setTxError(err instanceof Error ? err.message : 'Error');
    } finally {
      setTxLoading(false);
    }
  }

  // ── Close position ────────────────────────────────────────────────────────
  async function closePosition(positionId: number) {
    setTxLoading(true);
    setTxMsg('');
    setTxError('');
    try {
      const res = await fetch(`${API_BASE}/positions/close`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ trader, positionId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setTxMsg(`Position #${positionId} closed.`);
      await loadPositions();
    } catch (err: unknown) {
      setTxError(err instanceof Error ? err.message : 'Error');
    } finally {
      setTxLoading(false);
    }
  }

  const accentColor = side === 'btc' ? '#f7931a' : '#627eea';

  return (
    <div style={{ display: 'flex', gap: 24, flexWrap: 'wrap' }}>

      {/* ── Trade panel ────────────────────────────────────────────── */}
      <div style={{ ...s.panel, flex: '1 1 320px' }}>
        <h2 style={{ ...s.panelTitle, color: accentColor }}>
          {side === 'btc' ? '₿ BTC-Side' : 'Ξ ETH-Side'} Perp Trade
        </h2>

        {/* Market selector */}
        <label style={s.label}>Select Market (Meme Token)</label>
        {markets.length === 0 ? (
          <p style={s.empty}>No {side.toUpperCase()} markets yet. Launch one first.</p>
        ) : (
          <select
            style={s.select}
            value={selectedMarket}
            onChange={(e) => setSelectedMarket(e.target.value)}
          >
            {markets.map((m) => (
              <option key={m.memeToken} value={m.memeToken}>
                {m.memeToken.slice(0, 8)}…{m.memeToken.slice(-6)}
              </option>
            ))}
          </select>
        )}

        {/* Direction buttons */}
        <label style={s.label}>Direction</label>
        <div style={s.dirRow}>
          <button
            onClick={() => setIsLong(true)}
            style={{ ...s.dirBtn, ...(isLong ? s.longActive : {}) }}
          >
            Long ▲
          </button>
          <button
            onClick={() => setIsLong(false)}
            style={{ ...s.dirBtn, ...(!isLong ? s.shortActive : {}) }}
          >
            Short ▼
          </button>
        </div>

        {/* Leverage slider */}
        <label style={s.label}>Leverage: <strong style={{ color: accentColor }}>{leverage}×</strong></label>
        <input
          type="range"
          min={1}
          max={20}
          value={leverage}
          onChange={(e) => setLeverage(Number(e.target.value))}
          style={{ width: '100%', accentColor }}
        />
        <div style={s.leverageLabels}>
          <span>1×</span><span>5×</span><span>10×</span><span>20×</span>
        </div>

        {/* Collateral amount */}
        <label style={s.label}>Collateral ({collateral})</label>
        <input
          style={s.input}
          type="number"
          min="0"
          placeholder={`Amount in ${collateral}`}
          value={collAmt}
          onChange={(e) => setCollAmt(e.target.value)}
        />

        {/* PnL info */}
        {collAmt && (
          <div style={s.pnlInfo}>
            <div style={s.pnlRow}>
              <span>Position size</span>
              <span>{(Number(collAmt) * leverage).toFixed(4)} {collateral} notional</span>
            </div>
            <div style={s.pnlRow}>
              <span style={{ color: '#ff4d6d' }}>Liquidation at</span>
              <span>−40 % ({(Number(collAmt) * 0.4).toFixed(4)} {collateral} loss)</span>
            </div>
            <div style={s.pnlRow}>
              <span style={{ color: '#00e676' }}>Take-profit at</span>
              <span>+100 % ({(Number(collAmt) * 1.0).toFixed(4)} {collateral} profit)</span>
            </div>
          </div>
        )}

        {/* Wallet */}
        <label style={s.label}>Your Wallet Address</label>
        <input
          style={s.input}
          placeholder="0x…"
          value={trader}
          onChange={(e) => setTrader(e.target.value)}
        />

        {txError && <p style={s.error}>{txError}</p>}
        {txMsg   && <p style={s.success}>{txMsg}</p>}

        <button
          onClick={openPosition}
          disabled={txLoading || markets.length === 0}
          style={{
            ...s.btn,
            background: isLong ? '#00c853' : '#ff1744',
            ...(txLoading || markets.length === 0 ? s.btnDisabled : {}),
          }}
        >
          {txLoading ? 'Processing…' : isLong ? 'Open Long ▲' : 'Open Short ▼'}
        </button>
      </div>

      {/* ── Positions panel ─────────────────────────────────────────── */}
      <div style={{ ...s.panel, flex: '1 1 320px' }}>
        <h2 style={s.panelTitle}>My Open Positions</h2>
        <button
          onClick={loadPositions}
          disabled={posLoading}
          style={{ ...s.btn, background: accentColor, marginBottom: 16 }}
        >
          {posLoading ? 'Loading…' : 'Load Positions'}
        </button>

        {positions.length === 0 ? (
          <p style={s.empty}>No open positions found.</p>
        ) : (
          positions
            .filter((p) => p.isOpen)
            .map((pos) => (
              <div key={pos.positionId} style={s.posCard}>
                <div style={s.posHeader}>
                  <span style={{ fontWeight: 700, fontSize: 13 }}>
                    #{pos.positionId} — {pos.direction.toUpperCase()}
                  </span>
                  <span style={{ fontSize: 12, color: '#8080a0' }}>
                    {pos.leverage}× leverage
                  </span>
                </div>
                <div style={s.posRow}>
                  <span>Collateral</span>
                  <span>{pos.collateralAmount} {collateral}</span>
                </div>
                <div style={s.posRow}>
                  <span>Entry price</span>
                  <span>${(Number(pos.entryPrice) / 1e8).toLocaleString()}</span>
                </div>
                <div style={s.posRow}>
                  <span>Unrealised PnL</span>
                  <span style={{ color: pos.unrealisedPnL?.startsWith('-') ? '#ff4d6d' : '#00e676' }}>
                    {pos.unrealisedPnL ?? 'n/a'}
                  </span>
                </div>
                <div style={{ marginTop: 12, display: 'flex', gap: 8 }}>
                  <button
                    onClick={() => closePosition(pos.positionId)}
                    style={{ ...s.smallBtn, background: '#e040fb' }}
                  >
                    Close
                  </button>
                </div>
              </div>
            ))
        )}
      </div>
    </div>
  );
}

const s: Record<string, React.CSSProperties> = {
  panel:         { background: '#12122a', border: '1px solid #1e1e3a', borderRadius: 12, padding: 24 },
  panelTitle:    { fontSize: 18, fontWeight: 800, marginBottom: 20 },
  label:         { display: 'block', fontSize: 12, color: '#8080a0', marginTop: 14, marginBottom: 4 },
  select:        { width: '100%', background: '#0d0d1a', border: '1px solid #2a2a4a', borderRadius: 8, padding: '9px 12px', color: '#e8e8f0', fontSize: 14 },
  input:         { width: '100%', boxSizing: 'border-box', background: '#0d0d1a', border: '1px solid #2a2a4a', borderRadius: 8, padding: '9px 12px', color: '#e8e8f0', fontSize: 14 },
  dirRow:        { display: 'flex', gap: 12, marginTop: 4 },
  dirBtn:        { flex: 1, padding: '9px 0', borderRadius: 8, border: '1px solid #2a2a4a', background: '#0d0d1a', color: '#a0a0c0', cursor: 'pointer', fontWeight: 600, fontSize: 14 },
  longActive:    { border: '1px solid #00c853', color: '#00c853', background: '#001a07' },
  shortActive:   { border: '1px solid #ff1744', color: '#ff1744', background: '#1a0007' },
  leverageLabels:{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: '#50507a', marginTop: 2 },
  pnlInfo:       { background: '#0d0d1a', borderRadius: 8, padding: '12px 14px', marginTop: 12, fontSize: 13 },
  pnlRow:        { display: 'flex', justifyContent: 'space-between', marginBottom: 6, color: '#a0a0c0' },
  btn:           { width: '100%', padding: '12px', borderRadius: 8, border: 'none', color: '#fff', fontWeight: 700, fontSize: 14, cursor: 'pointer', marginTop: 16 },
  btnDisabled:   { opacity: 0.5, cursor: 'not-allowed' },
  smallBtn:      { padding: '7px 16px', borderRadius: 6, border: 'none', color: '#fff', fontWeight: 600, fontSize: 13, cursor: 'pointer' },
  error:         { color: '#ff4d6d', fontSize: 13, marginTop: 8 },
  success:       { color: '#00e676', fontSize: 13, marginTop: 8 },
  empty:         { color: '#50507a', fontSize: 13, marginTop: 8 },
  posCard:       { background: '#0d0d1a', border: '1px solid #1e1e3a', borderRadius: 8, padding: '14px', marginBottom: 12, fontSize: 13 },
  posHeader:     { display: 'flex', justifyContent: 'space-between', marginBottom: 8 },
  posRow:        { display: 'flex', justifyContent: 'space-between', color: '#9090b0', marginBottom: 4 },
};
