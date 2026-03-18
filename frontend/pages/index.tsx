import React from 'react';
import Link from 'next/link';

export default function Home() {
  return (
    <main style={s.main}>
      {/* ── Header ──────────────────────────────────────────────── */}
      <header style={s.header}>
        <div style={s.logoWrap}>
          <span style={s.logoIcon}>🚀</span>
          <span style={s.logoText}>PolkaPad</span>
        </div>
        <nav style={s.nav}>
          <Link href="/launch"    style={s.navLink}>Launch</Link>
          <Link href="/perps/btc" style={s.navLink}>BTC Perps</Link>
          <Link href="/perps/eth" style={s.navLink}>ETH Perps</Link>
        </nav>
      </header>

      {/* ── Hero ────────────────────────────────────────────────── */}
      <section style={s.hero}>
        <h1 style={s.heroTitle}>Meme Perp Launchpad</h1>
        <p style={s.heroSub}>
          Every token purchase <strong>automatically opens a leveraged perp position</strong> for the buyer.
          No extra steps — your BNB does double duty.
        </p>
        <div style={s.heroButtons}>
          <Link href="/launch"    style={{ ...s.btn, ...s.btnPrimary }}>Launch a Token</Link>
          <Link href="/perps/btc" style={{ ...s.btn, ...s.btnSecondary }}>Trade Perps</Link>
        </div>
      </section>

      {/* ── BNB flow diagram ─────────────────────────────────────── */}
      <section style={s.flow}>
        <h2 style={s.sectionTitle}>How Your BNB is Routed</h2>
        <div style={s.flowDiagram}>
          <FlowBox label="You send" value="1 BNB" color="#e040fb" />
          <Arrow />
          <div style={s.flowSplit}>
            <FlowBox label="Bonding Curve" value="0.75 BNB (75%)" sub="Buys tokens → seeds LP" color="#00bcd4" />
            <FlowBox label="Perp Market" value="0.25 BNB (25%)" sub="Auto-opens LONG 2×" color="#f7931a" />
          </div>
          <Arrow />
          <div style={s.flowSplit}>
            <FlowBox label="Token in wallet" value="✓" color="#00e676" />
            <FlowBox label="Perp position" value="0.5 BNB exposure" sub="-40% stop / +100% TP" color="#00e676" />
          </div>
        </div>
      </section>

      {/* ── Feature cards ───────────────────────────────────────── */}
      <section style={s.cards}>
        <FeatureCard icon="📈" title="Bonding Curve Sale"
          body="Linear price discovery. 75% of each BNB purchase stays in the curve to seed PancakeSwap LP at graduation." />
        <FeatureCard icon="⚡" title="Auto Perp Position"
          body="25% of every buy opens a LONG perp (2× leverage) for the buyer. No extra steps — it happens inside the same tx." />
        <FeatureCard icon="🛡️" title="Risk Controls On-Chain"
          body="Auto-liquidation at −40% loss. Auto take-profit at +100% profit. Chainlink price oracles. No off-chain keeper needed." />
        <FeatureCard icon="🔑" title="Standalone Perp Market"
          body="Users can also open long or short positions manually with up to 20× leverage — completely independent of the bonding curve." />
      </section>

      {/* ── Risk formula ─────────────────────────────────────────── */}
      <section style={s.formula}>
        <h2 style={s.sectionTitle}>Position Sizing Formula</h2>
        <div style={s.formulaBox}>
          <code style={s.formulaCode}>
            effectiveSize = (collateral × 0.40) / expectedVolatility
          </code>
          <p style={s.formulaDesc}>
            The formula from the PolkaPad whitepaper ensures the 40% stop-loss triggers
            at the expected volatility move, not before. BTC-side uses 50% vol (default),
            ETH-side uses 80% vol (default). Both are configurable by the market admin.
          </p>
          <div style={s.formulaExample}>
            <FormulaRow label="BTC/USD oracle, 50% expected vol, 2× leverage" liq="-20% BTC" tp="+50% BTC" />
            <FormulaRow label="ETH/USD oracle, 80% expected vol, 2× leverage" liq="-20% ETH" tp="+50% ETH" />
          </div>
        </div>
      </section>

      {/* ── Architecture ─────────────────────────────────────────── */}
      <section style={s.arch}>
        <h2 style={s.sectionTitle}>Architecture</h2>
        <ol style={s.archList}>
          <li>Creator calls <code>TokenFactory.createMemeWithPerp(name, symbol, supply, isBTCSide)</code></li>
          <li>ERC-20 + BondingCurve + PerpMarket clone deployed in one transaction</li>
          <li>BondingCurve is wired to PerpMarket: every <code>buy()</code> call auto-routes 25% to <code>PerpMarket.openPositionFor()</code></li>
          <li>PerpMarket is standalone: users can also call <code>openPosition{'{value}'}(isLong, leverage)</code> directly</li>
          <li>Chainlink BTC/USD or ETH/USD oracle tracks mark price for PnL</li>
          <li>Anyone can call <code>liquidate(id)</code> or <code>triggerTakeProfit(id)</code> when thresholds are hit</li>
          <li>After bonding curve fills → <code>LiquidityMigrator</code> seeds PancakeSwap LP</li>
        </ol>
      </section>

      <footer style={s.footer}>PolkaPad © {new Date().getFullYear()} — Built on BSC</footer>
    </main>
  );
}

function FlowBox({ label, value, sub, color }: { label: string; value: string; sub?: string; color: string }) {
  return (
    <div style={{ ...s.flowBox, borderColor: color }}>
      <div style={{ fontSize: 12, color: '#8080a0', marginBottom: 4 }}>{label}</div>
      <div style={{ fontWeight: 800, fontSize: 16, color }}>{value}</div>
      {sub && <div style={{ fontSize: 11, color: '#60607a', marginTop: 3 }}>{sub}</div>}
    </div>
  );
}

function Arrow() {
  return <div style={s.arrow}>→</div>;
}

function FeatureCard({ icon, title, body }: { icon: string; title: string; body: string }) {
  return (
    <div style={s.card}>
      <div style={{ fontSize: 28, marginBottom: 10 }}>{icon}</div>
      <h3 style={{ fontSize: 15, fontWeight: 700, marginBottom: 8 }}>{title}</h3>
      <p style={{ fontSize: 13, color: '#8080a0', lineHeight: 1.5 }}>{body}</p>
    </div>
  );
}

function FormulaRow({ label, liq, tp }: { label: string; liq: string; tp: string }) {
  return (
    <div style={s.fRow}>
      <span style={{ color: '#a0a0c0', flex: 2 }}>{label}</span>
      <span style={{ color: '#ff4d6d', flex: 1 }}>Liq: {liq}</span>
      <span style={{ color: '#00e676', flex: 1 }}>TP: {tp}</span>
    </div>
  );
}

const s: Record<string, React.CSSProperties> = {
  main:         { fontFamily: 'system-ui, sans-serif', background: '#0d0d1a', color: '#e8e8f0', minHeight: '100vh' },
  header:       { display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '16px 32px', borderBottom: '1px solid #1e1e3a' },
  logoWrap:     { display: 'flex', alignItems: 'center', gap: 10 },
  logoIcon:     { fontSize: 26 },
  logoText:     { fontSize: 22, fontWeight: 700, color: '#e040fb' },
  nav:          { display: 'flex', gap: 24 },
  navLink:      { color: '#a0a0c0', textDecoration: 'none', fontSize: 15 },
  hero:         { textAlign: 'center', padding: '72px 32px 40px' },
  heroTitle:    { fontSize: 46, fontWeight: 800, margin: '0 0 16px', background: 'linear-gradient(90deg,#e040fb,#00bcd4)', WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent' },
  heroSub:      { fontSize: 17, color: '#9090b0', maxWidth: 540, margin: '0 auto 28px', lineHeight: 1.6 },
  heroButtons:  { display: 'flex', gap: 16, justifyContent: 'center' },
  btn:          { padding: '12px 28px', borderRadius: 8, textDecoration: 'none', fontWeight: 600, fontSize: 15 },
  btnPrimary:   { background: '#e040fb', color: '#fff' },
  btnSecondary: { background: '#1e1e3a', color: '#e040fb', border: '1px solid #e040fb' },
  flow:         { padding: '48px 32px', maxWidth: 860, margin: '0 auto' },
  sectionTitle: { fontSize: 20, fontWeight: 700, marginBottom: 24 },
  flowDiagram:  { display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap' },
  flowSplit:    { display: 'flex', flexDirection: 'column', gap: 10 },
  flowBox:      { background: '#12122a', border: '1px solid', borderRadius: 10, padding: '12px 18px', minWidth: 160 },
  arrow:        { fontSize: 24, color: '#50507a' },
  cards:        { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(210px,1fr))', gap: 18, padding: '0 32px 56px', maxWidth: 1100, margin: '0 auto' },
  card:         { background: '#12122a', borderRadius: 12, padding: 22, border: '1px solid #1e1e3a' },
  formula:      { maxWidth: 860, margin: '0 auto', padding: '0 32px 56px' },
  formulaBox:   { background: '#12122a', border: '1px solid #1e1e3a', borderRadius: 12, padding: '24px 28px' },
  formulaCode:  { display: 'block', fontSize: 16, color: '#e040fb', fontFamily: 'monospace', marginBottom: 14 },
  formulaDesc:  { color: '#8080a0', fontSize: 13, lineHeight: 1.6, marginBottom: 16 },
  formulaExample:{ display: 'flex', flexDirection: 'column', gap: 8 },
  fRow:         { display: 'flex', gap: 16, fontSize: 13, flexWrap: 'wrap' },
  arch:         { background: '#12122a', margin: '0 32px 56px', borderRadius: 12, padding: '28px 36px', border: '1px solid #1e1e3a', maxWidth: 860 },
  archList:     { paddingLeft: 20, lineHeight: 2.2, color: '#a0a0c0', fontSize: 14 },
  footer:       { textAlign: 'center', padding: '24px', color: '#50507a', fontSize: 13 },
};
