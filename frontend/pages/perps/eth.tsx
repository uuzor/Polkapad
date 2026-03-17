/**
 * PolkaPad — ETH-Side Perps Page
 * Shows all ETH-collateral perp markets and the trading UI.
 */

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import PerpTradeUI, { MarketInfo } from '../../components/PerpTradeUI';

const API_BASE = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4100';

export default function ETHPerpsPage() {
  const [markets, setMarkets]   = useState<MarketInfo[]>([]);
  const [loading, setLoading]   = useState(true);
  const [error,   setError]     = useState('');

  useEffect(() => {
    fetch(`${API_BASE}/markets/eth-side`)
      .then((r) => r.json())
      .then((d) => setMarkets(d.markets ?? []))
      .catch(() => setError('Failed to load ETH-side markets.'))
      .finally(() => setLoading(false));
  }, []);

  return (
    <main style={s.main}>
      <header style={s.header}>
        <Link href="/" style={s.logo}>🚀 PolkaPad</Link>
        <nav style={s.nav}>
          <Link href="/launch"    style={s.navLink}>Launch</Link>
          <Link href="/perps/btc" style={s.navLink}>BTC Perps</Link>
        </nav>
      </header>

      <div style={s.container}>
        {/* Page header */}
        <div style={s.pageHeader}>
          <div style={s.badge}>Ξ ETH Side</div>
          <h1 style={s.title}>ETH-Side Perpetual Markets</h1>
          <p style={s.sub}>
            Trade meme token perps using <strong>WETH</strong> as collateral.
            Up to <strong>20× leverage</strong> · auto-liquidation at <strong>−40 %</strong> ·
            auto take-profit at <strong>+100 %</strong>.
          </p>
        </div>

        {/* Stats bar */}
        <div style={s.statsBar}>
          <StatPill label="Active Markets" value={String(markets.length)} />
          <StatPill label="Collateral"     value="WETH" />
          <StatPill label="Max Leverage"   value="20×" />
          <StatPill label="Stop-Loss"      value="−40 %" />
          <StatPill label="Take-Profit"    value="+100 %" />
        </div>

        {loading && <p style={s.info}>Loading ETH-side markets…</p>}
        {error   && <p style={s.error}>{error}</p>}

        {/* Market list (compact) */}
        {!loading && markets.length > 0 && (
          <div style={s.marketGrid}>
            {markets.map((m) => (
              <MarketCard key={m.memeToken} market={m} />
            ))}
          </div>
        )}

        {/* Trade UI */}
        {!loading && (
          <PerpTradeUI side="eth" markets={markets} collateral="WETH" />
        )}
      </div>
    </main>
  );
}

function MarketCard({ market }: { market: MarketInfo }) {
  return (
    <div style={s.card}>
      <div style={s.cardToken}>
        {market.memeToken.slice(0, 6)}…{market.memeToken.slice(-4)}
      </div>
      <div style={s.cardRow}>
        <span style={s.cardLabel}>Long OI</span>
        <span style={{ color: '#00c853' }}>{market.longOI}</span>
      </div>
      <div style={s.cardRow}>
        <span style={s.cardLabel}>Short OI</span>
        <span style={{ color: '#ff1744' }}>{market.shortOI}</span>
      </div>
    </div>
  );
}

function StatPill({ label, value }: { label: string; value: string }) {
  return (
    <div style={s.pill}>
      <span style={s.pillLabel}>{label}</span>
      <span style={s.pillValue}>{value}</span>
    </div>
  );
}

const s: Record<string, React.CSSProperties> = {
  main:        { fontFamily: 'system-ui, sans-serif', background: '#0d0d1a', color: '#e8e8f0', minHeight: '100vh' },
  header:      { display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '16px 32px', borderBottom: '1px solid #1e1e3a' },
  logo:        { fontSize: 20, fontWeight: 700, color: '#e040fb', textDecoration: 'none' },
  nav:         { display: 'flex', gap: 24 },
  navLink:     { color: '#a0a0c0', textDecoration: 'none', fontSize: 15 },
  container:   { maxWidth: 1100, margin: '0 auto', padding: '40px 24px' },
  pageHeader:  { marginBottom: 32 },
  badge:       { display: 'inline-block', background: '#050a1a', border: '1px solid #627eea', color: '#627eea', borderRadius: 20, padding: '3px 14px', fontSize: 12, fontWeight: 700, marginBottom: 12 },
  title:       { fontSize: 28, fontWeight: 800, marginBottom: 8 },
  sub:         { color: '#8080a0', fontSize: 14 },
  statsBar:    { display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 32 },
  pill:        { background: '#12122a', border: '1px solid #1e1e3a', borderRadius: 8, padding: '8px 16px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2 },
  pillLabel:   { fontSize: 11, color: '#60607a' },
  pillValue:   { fontSize: 15, fontWeight: 700, color: '#627eea' },
  info:        { color: '#8080a0', fontSize: 14 },
  error:       { color: '#ff4d6d', fontSize: 14 },
  marketGrid:  { display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(180px,1fr))', gap: 12, marginBottom: 32 },
  card:        { background: '#12122a', border: '1px solid #1e1e3a', borderRadius: 10, padding: 16 },
  cardToken:   { fontFamily: 'monospace', fontSize: 13, fontWeight: 700, marginBottom: 8 },
  cardRow:     { display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 4 },
  cardLabel:   { color: '#60607a' },
};
