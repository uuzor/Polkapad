/**
 * PolkaPad — BTC-Side Perps Page
 *
 * All markets here use the BTC/USD Chainlink oracle for PnL tracking.
 * Collateral is native BNB.
 *
 * When a user buys a token from any market listed here:
 *   25% of their BNB auto-opens a LONG position (2× leverage by default)
 *   tracked against BTC/USD price.
 */

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import PerpTradeUI, { MarketInfo } from '../../components/PerpTradeUI';

const API_BASE = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4100';

export default function BTCPerpsPage() {
  const [markets, setMarkets] = useState<MarketInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [error,   setError]   = useState('');

  useEffect(() => {
    fetch(`${API_BASE}/markets/btc-side`)
      .then((r) => r.json())
      .then((d) => setMarkets(d.markets ?? []))
      .catch(() => setError('Failed to load BTC-side markets.'))
      .finally(() => setLoading(false));
  }, []);

  return (
    <main style={s.main}>
      <header style={s.header}>
        <Link href="/" style={s.logo}>🚀 PolkaPad</Link>
        <nav style={s.nav}>
          <Link href="/launch"    style={s.navLink}>Launch</Link>
          <Link href="/perps/eth" style={s.navLink}>ETH Perps</Link>
        </nav>
      </header>

      <div style={s.container}>
        {/* Header */}
        <div style={s.badge}>₿ BTC Side</div>
        <h1 style={s.title}>BTC-Side Perpetual Markets</h1>
        <p style={s.sub}>
          Positions on all these markets track <strong>BTC/USD</strong> (Chainlink oracle).
          Collateral is <strong>native BNB</strong>. When you buy a meme token here,
          25% of your BNB auto-opens a LONG on BTC/USD at 2× leverage.
        </p>

        {/* Mechanics callout */}
        <div style={s.mechanic}>
          <div style={s.mechanicRow}>
            <span style={s.mechanicLabel}>Auto-position (from token buy)</span>
            <span style={s.mechanicVal}>LONG · 2× leverage · 25% of BNB</span>
          </div>
          <div style={s.mechanicRow}>
            <span style={{ ...s.mechanicLabel, color: '#ff4d6d' }}>Stop-loss</span>
            <span style={s.mechanicVal}>BTC/USD drops 20% → position −40% → auto-liquidated</span>
          </div>
          <div style={s.mechanicRow}>
            <span style={{ ...s.mechanicLabel, color: '#00e676' }}>Take-profit</span>
            <span style={s.mechanicVal}>BTC/USD rises 50% → position +100% → auto-closed</span>
          </div>
          <div style={s.mechanicRow}>
            <span style={s.mechanicLabel}>Manual trade</span>
            <span style={s.mechanicVal}>Long or short, 1–20× leverage, any BNB amount</span>
          </div>
        </div>

        {/* Stats */}
        <div style={s.statsBar}>
          <StatPill label="Markets"     val={String(markets.length)} color="#f7931a" />
          <StatPill label="Oracle"      val="BTC/USD"               color="#f7931a" />
          <StatPill label="Collateral"  val="BNB"                   color="#f7931a" />
          <StatPill label="Max Lev"     val="20×"                   color="#f7931a" />
          <StatPill label="Stop-Loss"   val="−40%"                  color="#ff4d6d" />
          <StatPill label="Take-Profit" val="+100%"                 color="#00e676" />
        </div>

        {loading && <p style={{ color: '#8080a0', fontSize: 14 }}>Loading…</p>}
        {error   && <p style={{ color: '#ff4d6d', fontSize: 14 }}>{error}</p>}

        {/* Market cards */}
        {!loading && markets.length > 0 && (
          <div style={s.grid}>
            {markets.map((m) => <MarketCard key={m.memeToken} m={m} />)}
          </div>
        )}

        {/* Trade UI */}
        {!loading && <PerpTradeUI side="btc" markets={markets} />}
      </div>
    </main>
  );
}

function MarketCard({ m }: { m: MarketInfo }) {
  return (
    <div style={s.card}>
      <div style={{ fontFamily: 'monospace', fontSize: 12, fontWeight: 700, marginBottom: 8, color: '#f7931a' }}>
        {m.memeToken.slice(0, 8)}…{m.memeToken.slice(-4)}
      </div>
      <div style={s.cardRow}><span style={s.cardLabel}>Auto perp</span><span>{m.perpRatioBps / 100}% → LONG {m.defaultLeverage}×</span></div>
      <div style={s.cardRow}><span style={s.cardLabel}>Long OI</span> <span style={{ color: '#00c853' }}>{m.longOI}</span></div>
      <div style={s.cardRow}><span style={s.cardLabel}>Short OI</span><span style={{ color: '#ff1744' }}>{m.shortOI}</span></div>
    </div>
  );
}

function StatPill({ label, val, color }: { label: string; val: string; color: string }) {
  return (
    <div style={s.pill}>
      <span style={{ fontSize: 10, color: '#60607a' }}>{label}</span>
      <span style={{ fontSize: 13, fontWeight: 700, color }}>{val}</span>
    </div>
  );
}

const s: Record<string, React.CSSProperties> = {
  main:        { fontFamily: 'system-ui, sans-serif', background: '#0d0d1a', color: '#e8e8f0', minHeight: '100vh' },
  header:      { display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '16px 32px', borderBottom: '1px solid #1e1e3a' },
  logo:        { fontSize: 20, fontWeight: 700, color: '#e040fb', textDecoration: 'none' },
  nav:         { display: 'flex', gap: 24 },
  navLink:     { color: '#a0a0c0', textDecoration: 'none', fontSize: 15 },
  container:   { maxWidth: 1100, margin: '0 auto', padding: '36px 24px' },
  badge:       { display: 'inline-block', background: '#1a0f00', border: '1px solid #f7931a', color: '#f7931a', borderRadius: 20, padding: '3px 14px', fontSize: 11, fontWeight: 700, marginBottom: 10 },
  title:       { fontSize: 26, fontWeight: 800, marginBottom: 8 },
  sub:         { color: '#8080a0', fontSize: 14, marginBottom: 20, lineHeight: 1.6 },
  mechanic:    { background: '#0f0f22', border: '1px solid #1e1e3a', borderRadius: 10, padding: '14px 18px', marginBottom: 24, fontSize: 13 },
  mechanicRow: { display: 'flex', gap: 16, marginBottom: 6, flexWrap: 'wrap' },
  mechanicLabel:{ color: '#8080a0', minWidth: 180 },
  mechanicVal: { color: '#c0c0e0' },
  statsBar:    { display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 28 },
  pill:        { background: '#12122a', border: '1px solid #1e1e3a', borderRadius: 8, padding: '7px 14px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2 },
  grid:        { display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(170px,1fr))', gap: 12, marginBottom: 28 },
  card:        { background: '#12122a', border: '1px solid #1e1e3a', borderRadius: 10, padding: 14 },
  cardRow:     { display: 'flex', justifyContent: 'space-between', fontSize: 11, marginBottom: 3 },
  cardLabel:   { color: '#60607a' },
};
