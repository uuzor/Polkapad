/**
 * PolkaPad — PerpTradeUI component
 *
 * Two panels:
 *   LEFT:  Manual trade panel  — open long/short by sending BNB directly
 *   RIGHT: Position list       — auto-opened (from buys) + manual, with close buttons
 *
 * Collateral: native BNB (no WBTC/WETH in the auto-route flow)
 * "BTC Side" / "ETH Side" refers to the Chainlink oracle used for PnL tracking.
 */

import React, { useState } from 'react';

const API_BASE = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4100';

export interface MarketInfo {
  memeToken:       string;
  bondingCurve:    string;
  marketAddress:   string;
  isBTCSide:       boolean;
  perpRatioBps:    number;
  defaultLeverage: number;
  longOI:          string;
  shortOI:         string;
}

export interface Position {
  positionId:       number;
  trader:           string;
  memeToken:        string;
  marketAddress:    string;
  direction:        'long' | 'short';
  collateralBNB:    string;
  leverage:         number;
  entryPrice:       string;  // 8-decimal Chainlink integer
  openedAt:         number;
  isOpen:           boolean;
  autoOpened:       boolean;
  unrealisedPnL?:   string;
  liquidationPrice?: string;
  takeProfitPrice?:  string;
}

interface Props {
  side:    'btc' | 'eth';
  markets: MarketInfo[];
}

export default function PerpTradeUI({ side, markets }: Props) {
  // ── Form state ────────────────────────────────────────────────────────────
  const [selectedMarket, setSelectedMarket] = useState(markets[0]?.memeToken ?? '');
  const [isLong,         setIsLong]         = useState(true);
  const [leverage,       setLeverage]       = useState(5);
  const [bnbAmount,      setBnbAmount]      = useState('');
  const [trader,         setTrader]         = useState('');

  // ── Positions state ────────────────────────────────────────────────────────
  const [positions,  setPositions]  = useState<Position[]>([]);
  const [posLoading, setPosLoading] = useState(false);

  // ── UI state ──────────────────────────────────────────────────────────────
  const [txLoading, setTxLoading] = useState(false);
  const [txMsg,     setTxMsg]     = useState('');
  const [txError,   setTxError]   = useState('');

  const accentColor = side === 'btc' ? '#f7931a' : '#627eea';
  const oracle      = side === 'btc' ? 'BTC/USD' : 'ETH/USD';

  // ── Load positions ─────────────────────────────────────────────────────────
  async function loadPositions() {
    if (!trader) { setTxError('Enter a wallet address first.'); return; }
    setPosLoading(true);
    setTxError('');
    try {
      const res  = await fetch(`${API_BASE}/positions/${trader}/open`);
      const data = await res.json();
      setPositions(data.positions ?? []);
    } catch {
      setTxError('Failed to load positions.');
    } finally {
      setPosLoading(false);
    }
  }

  // ── Open manual position ────────────────────────────────────────────────────
  async function openPosition() {
    if (!trader || !selectedMarket || !bnbAmount) {
      setTxError('Fill in wallet, market, and BNB amount.');
      return;
    }
    setTxLoading(true);
    setTxMsg('');
    setTxError('');
    try {
      const res  = await fetch(`${API_BASE}/positions/open`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          trader,
          memeToken:     selectedMarket,
          isLong,
          collateralBNB: bnbAmount,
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

  // ── Close position ──────────────────────────────────────────────────────────
  async function closePosition(positionId: number) {
    setTxLoading(true);
    setTxMsg('');
    setTxError('');
    try {
      const res  = await fetch(`${API_BASE}/positions/close`, {
        method:  'POST',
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

  // Compute risk levels for current input
  const collNum      = parseFloat(bnbAmount || '0');
  const maxLoss      = collNum * 0.4;
  const maxProfit    = collNum * 1.0;
  const posExposure  = collNum * leverage;

  return (
    <div style={{ display: 'flex', gap: 20, flexWrap: 'wrap', alignItems: 'flex-start' }}>

      {/* ── Manual trade panel ───────────────────────────────────── */}
      <div style={{ ...s.panel, flex: '1 1 300px' }}>
        <h2 style={{ ...s.panelTitle, color: accentColor }}>
          Manual Trade — {oracle} Oracle
        </h2>
        <p style={s.panelSub}>
          Send BNB directly as collateral. Up to 20× leverage.
          Collateral: <strong>native BNB</strong>.
        </p>

        {/* Market */}
        <label style={s.label}>Market (Meme Token)</label>
        {markets.length === 0 ? (
          <p style={s.empty}>No {side.toUpperCase()} markets yet — launch one first.</p>
        ) : (
          <select style={s.select} value={selectedMarket} onChange={(e) => setSelectedMarket(e.target.value)}>
            {markets.map((m) => (
              <option key={m.memeToken} value={m.memeToken}>
                {m.memeToken.slice(0, 8)}…{m.memeToken.slice(-4)}
              </option>
            ))}
          </select>
        )}

        {/* Direction */}
        <label style={s.label}>Direction</label>
        <div style={s.dirRow}>
          <button onClick={() => setIsLong(true)}
            style={{ ...s.dirBtn, ...(isLong ? s.longActive : {}) }}>
            Long ▲
          </button>
          <button onClick={() => setIsLong(false)}
            style={{ ...s.dirBtn, ...(!isLong ? s.shortActive : {}) }}>
            Short ▼
          </button>
        </div>

        {/* Leverage */}
        <label style={s.label}>
          Leverage: <strong style={{ color: accentColor }}>{leverage}×</strong>
        </label>
        <input type="range" min={1} max={20} value={leverage}
          onChange={(e) => setLeverage(Number(e.target.value))}
          style={{ width: '100%', accentColor }} />
        <div style={s.leverageLabels}><span>1×</span><span>5×</span><span>10×</span><span>20×</span></div>

        {/* BNB amount */}
        <label style={s.label}>Collateral (BNB)</label>
        <input style={s.input} type="number" min="0" step="0.01"
          placeholder="e.g. 0.1"
          value={bnbAmount} onChange={(e) => setBnbAmount(e.target.value)} />

        {/* Risk summary */}
        {collNum > 0 && (
          <div style={s.riskBox}>
            <RiskRow label="Position exposure" val={`${posExposure.toFixed(4)} BNB notional`} />
            <RiskRow label="Stop-loss trigger" val={`−${maxLoss.toFixed(4)} BNB (−40%)`}  color="#ff4d6d" />
            <RiskRow label="Take-profit trigger" val={`+${maxProfit.toFixed(4)} BNB (+100%)`} color="#00e676" />
            <RiskRow label="Sizing formula" val={`effectiveSize = coll × 0.40 / vol`} />
          </div>
        )}

        {/* Wallet */}
        <label style={s.label}>Your Wallet</label>
        <input style={s.input} placeholder="0x…" value={trader} onChange={(e) => setTrader(e.target.value)} />

        {txError && <p style={s.error}>{txError}</p>}
        {txMsg   && <p style={s.success}>{txMsg}</p>}

        <button onClick={openPosition}
          disabled={txLoading || markets.length === 0}
          style={{
            ...s.btn,
            background: isLong ? '#00c853' : '#ff1744',
            ...(txLoading || markets.length === 0 ? s.btnDisabled : {}),
          }}>
          {txLoading ? 'Processing…' : isLong ? 'Open Long ▲' : 'Open Short ▼'}
        </button>
      </div>

      {/* ── Positions panel ──────────────────────────────────────── */}
      <div style={{ ...s.panel, flex: '1 1 300px' }}>
        <h2 style={s.panelTitle}>Open Positions</h2>
        <p style={s.panelSub}>
          Includes <em>auto-positions</em> opened by token buys (marked ⚡) and manual positions.
        </p>

        <button onClick={loadPositions} disabled={posLoading}
          style={{ ...s.btn, background: accentColor, marginBottom: 16 }}>
          {posLoading ? 'Loading…' : 'Load My Positions'}
        </button>

        {positions.length === 0 ? (
          <p style={s.empty}>No open positions. Enter wallet and click Load.</p>
        ) : (
          positions.map((pos) => (
            <div key={pos.positionId} style={s.posCard}>
              <div style={s.posHeader}>
                <span style={{ fontWeight: 700, fontSize: 13 }}>
                  {pos.autoOpened ? '⚡ Auto' : '✋ Manual'} #{pos.positionId}
                  {' '}— {pos.direction.toUpperCase()}
                </span>
                <span style={{ fontSize: 12, color: '#8080a0' }}>{pos.leverage}× lev</span>
              </div>

              <PosRow label="Collateral"    val={`${pos.collateralBNB} BNB`} />
              <PosRow label="Entry price"   val={`$${(Number(pos.entryPrice) / 1e8).toLocaleString()}`} />
              {pos.liquidationPrice && (
                <PosRow label="Liq price"  val={`$${(Number(pos.liquidationPrice) / 1e8).toLocaleString()}`} color="#ff4d6d" />
              )}
              {pos.takeProfitPrice && (
                <PosRow label="TP price"   val={`$${(Number(pos.takeProfitPrice) / 1e8).toLocaleString()}`} color="#00e676" />
              )}
              {pos.unrealisedPnL !== undefined && (
                <PosRow label="Unreal PnL" val={pos.unrealisedPnL}
                  color={pos.unrealisedPnL.startsWith('-') ? '#ff4d6d' : '#00e676'} />
              )}

              <div style={{ marginTop: 10, display: 'flex', gap: 8 }}>
                <button onClick={() => closePosition(pos.positionId)}
                  style={{ ...s.smallBtn, background: '#e040fb' }}>
                  Close
                </button>
              </div>
            </div>
          ))
        )}

        {positions.length > 0 && (
          <div style={s.autoInfo}>
            ⚡ = opened automatically when you bought the token (25% of your BNB)
          </div>
        )}
      </div>
    </div>
  );
}

function RiskRow({ label, val, color }: { label: string; val: string; color?: string }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 4, color: '#9090b0' }}>
      <span>{label}</span><span style={{ color: color ?? '#c0c0e0' }}>{val}</span>
    </div>
  );
}

function PosRow({ label, val, color }: { label: string; val: string; color?: string }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 3, color: '#9090b0' }}>
      <span>{label}</span><span style={{ color: color ?? '#c0c0e0' }}>{val}</span>
    </div>
  );
}

const s: Record<string, React.CSSProperties> = {
  panel:         { background: '#12122a', border: '1px solid #1e1e3a', borderRadius: 12, padding: 22 },
  panelTitle:    { fontSize: 16, fontWeight: 800, marginBottom: 6 },
  panelSub:      { fontSize: 12, color: '#60607a', marginBottom: 16, lineHeight: 1.5 },
  label:         { display: 'block', fontSize: 11, color: '#8080a0', marginTop: 12, marginBottom: 3 },
  select:        { width: '100%', background: '#0d0d1a', border: '1px solid #2a2a4a', borderRadius: 8, padding: '8px 12px', color: '#e8e8f0', fontSize: 13 },
  input:         { width: '100%', boxSizing: 'border-box', background: '#0d0d1a', border: '1px solid #2a2a4a', borderRadius: 8, padding: '8px 12px', color: '#e8e8f0', fontSize: 13 },
  dirRow:        { display: 'flex', gap: 10, marginTop: 4 },
  dirBtn:        { flex: 1, padding: '8px 0', borderRadius: 8, border: '1px solid #2a2a4a', background: '#0d0d1a', color: '#a0a0c0', cursor: 'pointer', fontWeight: 600, fontSize: 13 },
  longActive:    { border: '1px solid #00c853', color: '#00c853', background: '#001a07' },
  shortActive:   { border: '1px solid #ff1744', color: '#ff1744', background: '#1a0007' },
  leverageLabels:{ display: 'flex', justifyContent: 'space-between', fontSize: 10, color: '#50507a', marginTop: 2 },
  riskBox:       { background: '#0a0a18', borderRadius: 8, padding: '10px 12px', marginTop: 10, border: '1px solid #1a1a30' },
  btn:           { width: '100%', padding: '11px', borderRadius: 8, border: 'none', color: '#fff', fontWeight: 700, fontSize: 13, cursor: 'pointer', marginTop: 14 },
  btnDisabled:   { opacity: 0.5, cursor: 'not-allowed' },
  smallBtn:      { padding: '6px 14px', borderRadius: 6, border: 'none', color: '#fff', fontWeight: 600, fontSize: 12, cursor: 'pointer' },
  error:         { color: '#ff4d6d', fontSize: 12, marginTop: 8 },
  success:       { color: '#00e676', fontSize: 12, marginTop: 8 },
  empty:         { color: '#50507a', fontSize: 12, marginTop: 8 },
  posCard:       { background: '#0d0d1a', border: '1px solid #1e1e3a', borderRadius: 8, padding: 12, marginBottom: 10 },
  posHeader:     { display: 'flex', justifyContent: 'space-between', marginBottom: 8 },
  autoInfo:      { fontSize: 11, color: '#50507a', marginTop: 12, textAlign: 'center' },
};
