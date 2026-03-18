/**
 * PolkaPad — Launch Page
 *
 * Creates a meme token with:
 *   • ERC-20 + BondingCurve (75% of each buy stays in curve)
 *   • PerpMarket clone       (25% of each buy auto-opens a LONG for the buyer)
 *
 * The perp market is ALSO standalone — any user can manually open long/short
 * positions directly via PerpMarket.openPosition{value}(isLong, leverage).
 */

import React, { useState } from 'react';
import Link from 'next/link';

const API_BASE = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4100';

interface LaunchResult {
  token:          string;
  bondingCurve:   string;
  perpMarket:     string;
  isBTCSide:      boolean;
  perpRatioBps:   number;
  defaultLeverage: number;
}

export default function LaunchPage() {
  const [name,      setName]      = useState('');
  const [symbol,    setSymbol]    = useState('');
  const [supply,    setSupply]    = useState('1000000000');
  const [isBTC,     setIsBTC]     = useState(true);
  const [treasury,  setTreasury]  = useState('');
  const [loading,   setLoading]   = useState(false);
  const [result,    setResult]    = useState<LaunchResult | null>(null);
  const [error,     setError]     = useState('');

  async function handleLaunch(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setResult(null);
    if (!name || !symbol || !supply || !treasury) { setError('All fields are required.'); return; }

    setLoading(true);
    try {
      const res  = await fetch(`${API_BASE}/create-perp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, symbol: symbol.toUpperCase(), totalSupply: Number(supply), isBTCSide: isBTC, treasury }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Launch failed');
      setResult(data as LaunchResult);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unknown error');
    } finally {
      setLoading(false);
    }
  }

  return (
    <main style={s.main}>
      <header style={s.header}>
        <Link href="/" style={s.logo}>🚀 PolkaPad</Link>
        <nav style={s.nav}>
          <Link href="/perps/btc" style={s.navLink}>BTC Perps</Link>
          <Link href="/perps/eth" style={s.navLink}>ETH Perps</Link>
        </nav>
      </header>

      <div style={s.container}>
        <h1 style={s.title}>Launch Meme + Perp</h1>
        <p style={s.sub}>
          Deploys an ERC-20 token, a bonding curve sale, and a standalone perpetual market
          in a single transaction. Every token purchase will automatically route 25% of the
          buyer's BNB to open a LONG perp position for them.
        </p>

        {/* How it works callout */}
        <div style={s.callout}>
          <div style={s.calloutTitle}>💡 What happens when someone buys your token</div>
          <div style={s.calloutRow}>
            <span style={{ color: '#00bcd4' }}>75% of BNB</span>
            <span style={{ color: '#8080a0' }}>→ BondingCurve (seeds PancakeSwap LP at graduation)</span>
          </div>
          <div style={s.calloutRow}>
            <span style={{ color: '#f7931a' }}>25% of BNB</span>
            <span style={{ color: '#8080a0' }}>→ PerpMarket.openPositionFor(buyer, LONG, 2×)</span>
          </div>
          <div style={{ ...s.calloutRow, marginTop: 8, fontSize: 12, color: '#50507a' }}>
            Auto stop-loss at −40% · Auto take-profit at +100% · Collateral: native BNB
          </div>
        </div>

        <form onSubmit={handleLaunch} style={s.form}>
          <label style={s.label}>Token Name</label>
          <input style={s.input} placeholder="e.g. PepePad" value={name} onChange={(e) => setName(e.target.value)} />

          <label style={s.label}>Token Symbol</label>
          <input style={s.input} placeholder="e.g. PEPEPAD" value={symbol} onChange={(e) => setSymbol(e.target.value.toUpperCase())} maxLength={10} />

          <label style={s.label}>Total Supply (whole tokens)</label>
          <input style={s.input} type="number" min="1" value={supply} onChange={(e) => setSupply(e.target.value)} />

          {/* Oracle / Side selection */}
          <label style={s.label}>Perp Market Oracle (which asset tracks your position PnL)</label>
          <div style={s.toggle}>
            <button type="button" onClick={() => setIsBTC(true)}
              style={{ ...s.toggleBtn, ...(isBTC ? s.btcActive : {}) }}>
              ₿ BTC/USD Oracle
            </button>
            <button type="button" onClick={() => setIsBTC(false)}
              style={{ ...s.toggleBtn, ...(!isBTC ? s.ethActive : {}) }}>
              Ξ ETH/USD Oracle
            </button>
          </div>
          <p style={s.hint}>
            {isBTC
              ? 'Positions track BTC/USD (Chainlink). Buyers auto-LONG BTC at 2× leverage with 25% of their BNB.'
              : 'Positions track ETH/USD (Chainlink). Buyers auto-LONG ETH at 2× leverage with 25% of their BNB.'}
          </p>

          <label style={s.label}>Treasury Address (receives 1% bonding-curve fee)</label>
          <input style={s.input} placeholder="0x…" value={treasury} onChange={(e) => setTreasury(e.target.value)} />

          {error && <p style={s.error}>{error}</p>}

          <button type="submit" disabled={loading} style={{ ...s.btn, ...(loading ? s.btnDisabled : {}) }}>
            {loading ? 'Deploying contracts…' : '🚀 Launch Token + Perp Market'}
          </button>
        </form>

        {result && (
          <div style={s.result}>
            <h2 style={s.resultTitle}>✅ Launched!</h2>
            <ResultRow label="Token"          value={result.token} />
            <ResultRow label="Bonding Curve"  value={result.bondingCurve} />
            <ResultRow label="Perp Market"    value={result.perpMarket} />
            <ResultRow label="Oracle"         value={result.isBTCSide ? 'BTC/USD' : 'ETH/USD'} />
            <ResultRow label="Perp Ratio"     value={`${result.perpRatioBps / 100}% of each buy → perp`} />
            <ResultRow label="Auto Leverage"  value={`${result.defaultLeverage}×`} />

            <div style={s.riskTable}>
              <div style={s.riskRow}>
                <span style={{ color: '#ff4d6d' }}>Stop-loss trigger</span>
                <span>Loss ≥ 40% of collateral (contract auto-liquidates)</span>
              </div>
              <div style={s.riskRow}>
                <span style={{ color: '#00e676' }}>Take-profit trigger</span>
                <span>Profit ≥ 100% of collateral (contract auto-closes)</span>
              </div>
            </div>

            <Link href={result.isBTCSide ? '/perps/btc' : '/perps/eth'} style={s.tradeLink}>
              View {result.isBTCSide ? 'BTC' : 'ETH'} Perp Markets →
            </Link>
          </div>
        )}
      </div>
    </main>
  );
}

function ResultRow({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ marginBottom: 8 }}>
      <span style={{ color: '#8080a0', fontSize: 12 }}>{label}: </span>
      <code style={{ fontSize: 13, color: '#e040fb', wordBreak: 'break-all' }}>{value}</code>
    </div>
  );
}

const s: Record<string, React.CSSProperties> = {
  main:        { fontFamily: 'system-ui, sans-serif', background: '#0d0d1a', color: '#e8e8f0', minHeight: '100vh' },
  header:      { display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '16px 32px', borderBottom: '1px solid #1e1e3a' },
  logo:        { fontSize: 20, fontWeight: 700, color: '#e040fb', textDecoration: 'none' },
  nav:         { display: 'flex', gap: 24 },
  navLink:     { color: '#a0a0c0', textDecoration: 'none', fontSize: 15 },
  container:   { maxWidth: 560, margin: '48px auto', padding: '0 24px' },
  title:       { fontSize: 26, fontWeight: 800, marginBottom: 8 },
  sub:         { color: '#8080a0', fontSize: 14, marginBottom: 24, lineHeight: 1.6 },
  callout:     { background: '#0a1020', border: '1px solid #1a2a3a', borderRadius: 10, padding: '16px 18px', marginBottom: 24 },
  calloutTitle:{ fontSize: 13, fontWeight: 700, marginBottom: 10, color: '#c0c0e0' },
  calloutRow:  { display: 'flex', gap: 12, fontSize: 13, marginBottom: 6, flexWrap: 'wrap' },
  form:        { display: 'flex', flexDirection: 'column', gap: 4 },
  label:       { fontSize: 12, color: '#a0a0c0', marginTop: 16, marginBottom: 4 },
  input:       { background: '#12122a', border: '1px solid #2a2a4a', borderRadius: 8, padding: '10px 14px', color: '#e8e8f0', fontSize: 15 },
  toggle:      { display: 'flex', gap: 12, marginTop: 4 },
  toggleBtn:   { flex: 1, padding: '10px 0', borderRadius: 8, border: '1px solid #2a2a4a', background: '#12122a', color: '#a0a0c0', cursor: 'pointer', fontSize: 14, fontWeight: 600 },
  btcActive:   { border: '1px solid #f7931a', color: '#f7931a', background: '#1a0f00' },
  ethActive:   { border: '1px solid #627eea', color: '#627eea', background: '#05091a' },
  hint:        { fontSize: 12, color: '#60607a', marginTop: 6 },
  error:       { color: '#ff4d6d', fontSize: 13, marginTop: 8 },
  btn:         { marginTop: 24, padding: '13px', borderRadius: 8, background: '#e040fb', color: '#fff', border: 'none', fontWeight: 700, fontSize: 15, cursor: 'pointer' },
  btnDisabled: { opacity: 0.6, cursor: 'not-allowed' },
  result:      { marginTop: 32, background: '#12122a', border: '1px solid #2a2a4a', borderRadius: 12, padding: 24 },
  resultTitle: { fontSize: 17, fontWeight: 700, marginBottom: 16, color: '#00e676' },
  riskTable:   { background: '#0d0d1a', borderRadius: 8, padding: '12px', marginTop: 16, fontSize: 12, display: 'flex', flexDirection: 'column', gap: 8 },
  riskRow:     { display: 'flex', gap: 12, flexWrap: 'wrap' },
  tradeLink:   { display: 'inline-block', marginTop: 16, color: '#e040fb', textDecoration: 'none', fontWeight: 600 },
};
