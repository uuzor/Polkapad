import React from 'react';
import Link from 'next/link';

export default function Home() {
  return (
    <main style={styles.main}>
      {/* ── Header ──────────────────────────────────────────────── */}
      <header style={styles.header}>
        <div style={styles.logoWrap}>
          {/* Logo placeholder */}
          <div style={styles.logoIcon}>🚀</div>
          <span style={styles.logoText}>PolkaPad</span>
        </div>
        <nav style={styles.nav}>
          <Link href="/launch" style={styles.navLink}>Launch</Link>
          <Link href="/perps/btc" style={styles.navLink}>BTC Perps</Link>
          <Link href="/perps/eth" style={styles.navLink}>ETH Perps</Link>
        </nav>
      </header>

      {/* ── Hero ────────────────────────────────────────────────── */}
      <section style={styles.hero}>
        <h1 style={styles.heroTitle}>Meme Perp Launchpad</h1>
        <p style={styles.heroSub}>
          Launch a meme token with a bonding curve <em>and</em> a built-in
          perpetual futures market — in one transaction.
        </p>
        <div style={styles.heroButtons}>
          <Link href="/launch" style={{ ...styles.btn, ...styles.btnPrimary }}>
            Launch a Token
          </Link>
          <Link href="/perps/btc" style={{ ...styles.btn, ...styles.btnSecondary }}>
            Trade Perps
          </Link>
        </div>
      </section>

      {/* ── Feature cards ───────────────────────────────────────── */}
      <section style={styles.cards}>
        <FeatureCard
          icon="📈"
          title="Bonding Curve Sale"
          body="Linear price discovery — early buyers get the best price. BNB raised seeds the PancakeSwap LP automatically."
        />
        <FeatureCard
          icon="₿"
          title="BTC-Side Perps"
          body="Trade perpetual positions on your meme token using WBTC as collateral. Up to 20× leverage."
        />
        <FeatureCard
          icon="Ξ"
          title="ETH-Side Perps"
          body="Trade perpetual positions on your meme token using WETH as collateral. Up to 20× leverage."
        />
        <FeatureCard
          icon="🛡️"
          title="Risk Controls"
          body="Auto-liquidation at 40 % loss. Auto take-profit at 100 % gain. Chainlink-powered mark prices."
        />
      </section>

      {/* ── Architecture summary ─────────────────────────────────── */}
      <section style={styles.arch}>
        <h2 style={styles.archTitle}>How It Works</h2>
        <ol style={styles.archList}>
          <li>Creator calls <code>createMemeWithPerp(name, symbol, supply, isBTCSide)</code></li>
          <li>ERC-20 token + BondingCurve + PerpMarket are deployed in one tx</li>
          <li>Traders buy tokens via the bonding curve (BNB → token)</li>
          <li>Traders deposit WBTC or WETH into the collateral vault</li>
          <li>Traders open long/short perp positions with up to 20× leverage</li>
          <li>Positions auto-close at −40 % loss or +100 % profit</li>
          <li>Once bonding curve fills, liquidity auto-migrates to PancakeSwap</li>
        </ol>
      </section>

      <footer style={styles.footer}>
        <p>PolkaPad © {new Date().getFullYear()} — Built on BSC</p>
      </footer>
    </main>
  );
}

function FeatureCard({ icon, title, body }: { icon: string; title: string; body: string }) {
  return (
    <div style={styles.card}>
      <div style={styles.cardIcon}>{icon}</div>
      <h3 style={styles.cardTitle}>{title}</h3>
      <p style={styles.cardBody}>{body}</p>
    </div>
  );
}

// ── Inline styles (no extra dep required) ─────────────────────────────────────

const styles: Record<string, React.CSSProperties> = {
  main:        { fontFamily: 'system-ui, sans-serif', background: '#0d0d1a', color: '#e8e8f0', minHeight: '100vh' },
  header:      { display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '16px 32px', borderBottom: '1px solid #1e1e3a' },
  logoWrap:    { display: 'flex', alignItems: 'center', gap: 10 },
  logoIcon:    { fontSize: 28 },
  logoText:    { fontSize: 22, fontWeight: 700, color: '#e040fb' },
  nav:         { display: 'flex', gap: 24 },
  navLink:     { color: '#a0a0c0', textDecoration: 'none', fontSize: 15 },
  hero:        { textAlign: 'center', padding: '80px 32px 48px' },
  heroTitle:   { fontSize: 48, fontWeight: 800, margin: '0 0 16px', background: 'linear-gradient(90deg,#e040fb,#00bcd4)', WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent' },
  heroSub:     { fontSize: 18, color: '#9090b0', maxWidth: 540, margin: '0 auto 32px' },
  heroButtons: { display: 'flex', gap: 16, justifyContent: 'center' },
  btn:         { padding: '12px 28px', borderRadius: 8, textDecoration: 'none', fontWeight: 600, fontSize: 15 },
  btnPrimary:  { background: '#e040fb', color: '#fff' },
  btnSecondary:{ background: '#1e1e3a', color: '#e040fb', border: '1px solid #e040fb' },
  cards:       { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(220px,1fr))', gap: 20, padding: '0 32px 64px' },
  card:        { background: '#12122a', borderRadius: 12, padding: 24, border: '1px solid #1e1e3a' },
  cardIcon:    { fontSize: 32, marginBottom: 12 },
  cardTitle:   { fontSize: 16, fontWeight: 700, marginBottom: 8 },
  cardBody:    { fontSize: 14, color: '#8080a0', lineHeight: 1.5 },
  arch:        { background: '#12122a', margin: '0 32px 64px', borderRadius: 12, padding: '32px 40px', border: '1px solid #1e1e3a' },
  archTitle:   { fontSize: 20, fontWeight: 700, marginBottom: 20 },
  archList:    { paddingLeft: 20, lineHeight: 2, color: '#a0a0c0', fontSize: 14 },
  footer:      { textAlign: 'center', padding: '24px', color: '#50507a', fontSize: 13 },
};
