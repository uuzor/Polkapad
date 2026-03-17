/**
 * PolkaPad — Launch Page
 * Lets a user create a new meme token with an attached perp market.
 */

import React, { useState } from 'react';
import Link from 'next/link';

const API_BASE = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4100';

interface LaunchResult {
  token:       string;
  bondingCurve: string;
  perpMarket:  string;
  isBTCSide:   boolean;
}

export default function LaunchPage() {
  const [name,        setName]        = useState('');
  const [symbol,      setSymbol]      = useState('');
  const [supply,      setSupply]      = useState('1000000000');
  const [isBTCSide,   setIsBTCSide]   = useState(true);
  const [treasury,    setTreasury]    = useState('');
  const [loading,     setLoading]     = useState(false);
  const [result,      setResult]      = useState<LaunchResult | null>(null);
  const [error,       setError]       = useState('');

  async function handleLaunch(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setResult(null);

    if (!name || !symbol || !supply || !treasury) {
      setError('All fields are required.');
      return;
    }

    setLoading(true);
    try {
      const res = await fetch(`${API_BASE}/create-perp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          symbol: symbol.toUpperCase(),
          totalSupply: Number(supply),
          isBTCSide,
          treasury,
        }),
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
          Deploy an ERC-20 token with a bonding curve sale and a perpetual
          futures market in a single transaction.
        </p>

        <form onSubmit={handleLaunch} style={s.form}>
          {/* Token name */}
          <label style={s.label}>Token Name</label>
          <input
            style={s.input}
            placeholder="e.g. PepePad"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />

          {/* Token symbol */}
          <label style={s.label}>Token Symbol</label>
          <input
            style={s.input}
            placeholder="e.g. PEPEPAD"
            value={symbol}
            onChange={(e) => setSymbol(e.target.value.toUpperCase())}
            maxLength={10}
          />

          {/* Total supply */}
          <label style={s.label}>Total Supply (whole tokens)</label>
          <input
            style={s.input}
            type="number"
            min="1"
            value={supply}
            onChange={(e) => setSupply(e.target.value)}
          />

          {/* Trading side toggle */}
          <label style={s.label}>Trading Side (Perp Collateral)</label>
          <div style={s.toggle}>
            <button
              type="button"
              onClick={() => setIsBTCSide(true)}
              style={{ ...s.toggleBtn, ...(isBTCSide ? s.toggleActive : {}) }}
            >
              ₿ BTC Side (WBTC)
            </button>
            <button
              type="button"
              onClick={() => setIsBTCSide(false)}
              style={{ ...s.toggleBtn, ...(!isBTCSide ? s.toggleActive : {}) }}
            >
              Ξ ETH Side (WETH)
            </button>
          </div>
          <p style={s.hint}>
            {isBTCSide
              ? 'Traders will use WBTC as collateral to open perp positions on this token.'
              : 'Traders will use WETH as collateral to open perp positions on this token.'}
          </p>

          {/* Treasury */}
          <label style={s.label}>Treasury Address (receives 1 % bonding-curve fee)</label>
          <input
            style={s.input}
            placeholder="0x…"
            value={treasury}
            onChange={(e) => setTreasury(e.target.value)}
          />

          {error && <p style={s.error}>{error}</p>}

          <button type="submit" disabled={loading} style={{ ...s.btn, ...(loading ? s.btnDisabled : {}) }}>
            {loading ? 'Launching…' : 'Launch Token + Perp Market'}
          </button>
        </form>

        {/* Result */}
        {result && (
          <div style={s.result}>
            <h2 style={s.resultTitle}>Launched!</h2>
            <ResultRow label="Token"         value={result.token} />
            <ResultRow label="Bonding Curve" value={result.bondingCurve} />
            <ResultRow label="Perp Market"   value={result.perpMarket} />
            <ResultRow label="Side"          value={result.isBTCSide ? 'BTC (WBTC)' : 'ETH (WETH)'} />
            <Link
              href={result.isBTCSide ? '/perps/btc' : '/perps/eth'}
              style={s.tradeLink}
            >
              Go to {result.isBTCSide ? 'BTC' : 'ETH'} Perps →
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
      <span style={{ color: '#8080a0', fontSize: 13 }}>{label}: </span>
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
  container:   { maxWidth: 540, margin: '48px auto', padding: '0 24px' },
  title:       { fontSize: 28, fontWeight: 800, marginBottom: 8 },
  sub:         { color: '#8080a0', fontSize: 14, marginBottom: 32 },
  form:        { display: 'flex', flexDirection: 'column', gap: 4 },
  label:       { fontSize: 13, color: '#a0a0c0', marginTop: 16, marginBottom: 4 },
  input:       { background: '#12122a', border: '1px solid #2a2a4a', borderRadius: 8, padding: '10px 14px', color: '#e8e8f0', fontSize: 15, outline: 'none' },
  toggle:      { display: 'flex', gap: 12, marginTop: 4 },
  toggleBtn:   { flex: 1, padding: '10px 0', borderRadius: 8, border: '1px solid #2a2a4a', background: '#12122a', color: '#a0a0c0', cursor: 'pointer', fontSize: 14, fontWeight: 600 },
  toggleActive:{ border: '1px solid #e040fb', color: '#e040fb', background: '#1a0a20' },
  hint:        { fontSize: 12, color: '#60607a', marginTop: 6, marginBottom: 0 },
  error:       { color: '#ff4d6d', fontSize: 13, marginTop: 8 },
  btn:         { marginTop: 24, padding: '13px', borderRadius: 8, background: '#e040fb', color: '#fff', border: 'none', fontWeight: 700, fontSize: 15, cursor: 'pointer' },
  btnDisabled: { opacity: 0.6, cursor: 'not-allowed' },
  result:      { marginTop: 32, background: '#12122a', border: '1px solid #2a2a4a', borderRadius: 12, padding: 24 },
  resultTitle: { fontSize: 18, fontWeight: 700, marginBottom: 16, color: '#00e676' },
  tradeLink:   { display: 'inline-block', marginTop: 16, color: '#e040fb', textDecoration: 'none', fontWeight: 600 },
};
