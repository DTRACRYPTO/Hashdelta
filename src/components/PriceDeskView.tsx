import { useEffect, useMemo, useState } from 'react';
import { buildPriceLadder } from '../lib/dexService';
import {
  formatNumber,
  roundNum,
  type CurveMode,
  type DexWallet,
  type HederaToken,
} from '../types/dex';

interface PriceDeskViewProps {
  tokens: HederaToken[];
  selectedToken: HederaToken | null;
  onSelectTokenId: (tokenDocId: string) => void;
  wallet: DexWallet | null;
  currentUid: string | null;
  onSignIn: () => Promise<void>;
  onPublishPriceDesk: (params: {
    token: HederaToken;
    anchorPriceHbar: number;
    hbarUsdRate: number;
    spreadPct: number;
    levels: number;
    stepPct: number;
    baseOrderSize: number;
    curveMode: CurveMode;
    publishBidLadder: boolean;
    publishAskLadder: boolean;
  }) => Promise<{ ordersCreated: number }>;
  onNavigate: (tab: 'trade' | 'list-token' | 'balances') => void;
}

export function PriceDeskView({
  tokens,
  selectedToken,
  onSelectTokenId,
  wallet,
  currentUid,
  onSignIn,
  onPublishPriceDesk,
  onNavigate,
}: PriceDeskViewProps) {
  const [hbarUsdRate, setHbarUsdRate] = useState('0.24');
  const [anchorPriceHbar, setAnchorPriceHbar] = useState(
    selectedToken ? String(selectedToken.referencePriceHbar) : '1'
  );
  const [spreadPct, setSpreadPct] = useState('2.0');
  const [levels, setLevels] = useState(4);
  const [stepPct, setStepPct] = useState('2.5');
  const [baseOrderSize, setBaseOrderSize] = useState('100');
  const [curveMode, setCurveMode] = useState<CurveMode>('linear');
  const [publishBids, setPublishBids] = useState(true);
  const [publishAsks, setPublishAsks] = useState(true);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    if (selectedToken) {
      setAnchorPriceHbar(String(selectedToken.referencePriceHbar));
    }
  }, [selectedToken?.id]);

  const numericHbarUsd = Math.max(0.0001, Number(hbarUsdRate) || 0.24);
  const numericAnchorHbar = Math.max(0.000001, Number(anchorPriceHbar) || 0);
  const numericUsdPrice = roundNum(numericAnchorHbar * numericHbarUsd, 6);

  const normalizedSupply = useMemo(() => {
    if (!selectedToken) return 0;
    const raw = Number(selectedToken.totalSupply);
    if (!Number.isFinite(raw) || raw <= 0) return 0;
    return raw / Math.pow(10, Math.min(selectedToken.decimals, 12));
  }, [selectedToken]);

  const impliedFdvUsd = normalizedSupply > 0 ? normalizedSupply * numericUsdPrice : 0;

  const handleUsdPriceChange = (usdValStr: string) => {
    const usdVal = Number(usdValStr);
    if (Number.isFinite(usdVal) && usdVal > 0) {
      setAnchorPriceHbar(String(roundNum(usdVal / numericHbarUsd, 6)));
    }
  };

  const handleFdvChange = (fdvStr: string) => {
    const fdv = Number(fdvStr);
    if (Number.isFinite(fdv) && fdv > 0 && normalizedSupply > 0) {
      const unitUsd = fdv / normalizedSupply;
      setAnchorPriceHbar(String(roundNum(unitUsd / numericHbarUsd, 6)));
    }
  };

  const ladder = useMemo(() => {
    return buildPriceLadder({
      anchorPriceHbar: numericAnchorHbar,
      spreadPct: Math.max(0, Math.min(50, Number(spreadPct) || 2)),
      levels,
      stepPct: Math.max(0.1, Math.min(25, Number(stepPct) || 2.5)),
      baseOrderSize: Math.max(0.01, Number(baseOrderSize) || 100),
      curveMode,
    });
  }, [numericAnchorHbar, spreadPct, levels, stepPct, baseOrderSize, curveMode]);

  const requiredHbar = publishBids
    ? roundNum(ladder.bids.reduce((acc, q) => acc + q.totalHbar, 0), 4)
    : 0;
  const requiredTokens = publishAsks
    ? roundNum(ladder.asks.reduce((acc, q) => acc + q.amount, 0), 4)
    : 0;

  const handlePublish = async (withLadder: boolean) => {
    if (!selectedToken) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await onPublishPriceDesk({
        token: selectedToken,
        anchorPriceHbar: numericAnchorHbar,
        hbarUsdRate: numericHbarUsd,
        spreadPct: Number(spreadPct) || 2,
        levels,
        stepPct: Number(stepPct) || 2.5,
        baseOrderSize: Number(baseOrderSize) || 100,
        curveMode,
        publishBidLadder: withLadder && publishBids,
        publishAskLadder: withLadder && publishAsks,
      });
      setFeedback({
        type: 'ok',
        text:
          res.ordersCreated > 0
            ? `Anchor price set to ${formatNumber(numericAnchorHbar, 6)} HBAR and published ${res.ordersCreated} live orders to the book.`
            : `Updated ${selectedToken.symbol} anchor price to ${formatNumber(numericAnchorHbar, 6)} HBAR.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to save Price Desk settings.',
      });
    } finally {
      setBusy(false);
    }
  };

  if (!selectedToken) {
    return (
      <div className="max-w-2xl mx-auto px-4 py-14 text-center space-y-4">
        <h1 className="text-2xl font-display font-semibold text-white">
          Hedera Token Price Desk
        </h1>
        <p className="text-sm text-slate-400">
          Self-list a Hedera Token ID first or load starter Hedera tokens in Trade to configure prices and publish liquidity ladders.
        </p>
        <button
          type="button"
          onClick={() => onNavigate('list-token')}
          className="px-5 py-2.5 text-sm font-semibold bg-emerald-400 hover:bg-emerald-300 text-slate-950 rounded-md cursor-pointer"
        >
          Self-List a Hedera Token ID
        </button>
      </div>
    );
  }

  // SVG Curve Preview points
  const chartW = 560;
  const chartH = 190;
  const allQuotes = [
    ...ladder.bids.slice().reverse(),
    ...ladder.asks,
  ];
  const minPrice = Math.min(...allQuotes.map((q) => q.priceHbar), numericAnchorHbar * 0.9);
  const maxPrice = Math.max(...allQuotes.map((q) => q.priceHbar), numericAnchorHbar * 1.1);
  const priceSpan = Math.max(maxPrice - minPrice, 0.000001);
  const maxAmount = Math.max(...allQuotes.map((q) => q.amount), 1);

  return (
    <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-6 space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-800 pb-5">
        <div>
          <h1 className="text-2xl font-display font-semibold text-white">
            Token Price Desk
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            Set reference HBAR or USD valuations for any self-listed Hedera HTS token and publish live bid/ask quote ladders onto the order book.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <label htmlFor="price-desk-token" className="text-xs text-slate-400">
            Target Token
          </label>
          <select
            id="price-desk-token"
            value={selectedToken.id}
            onChange={(e) => onSelectTokenId(e.target.value)}
            className="px-3 py-2 bg-[#111722] border border-slate-700 rounded-md text-xs font-mono text-white focus:outline-none focus:border-emerald-500"
          >
            {tokens.map((t) => (
              <option key={t.id} value={t.id}>
                {t.symbol} ({t.hederaTokenId})
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Pricing & Valuation Controls */}
        <div className="lg:col-span-5 bg-[#111722] border border-slate-800 rounded-lg p-5 space-y-5">
          <div className="flex items-center justify-between border-b border-slate-800 pb-3">
            <h2 className="text-sm font-display font-semibold text-white">
              Price & Valuation Calculator
            </h2>
            <span className="text-xs font-mono text-slate-400">
              {selectedToken.hederaTokenId}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label htmlFor="anchor-hbar" className="block text-xs text-slate-300">
                Unit Price (HBAR)
              </label>
              <input
                id="anchor-hbar"
                type="number"
                step="any"
                min="0.000001"
                value={anchorPriceHbar}
                onChange={(e) => setAnchorPriceHbar(e.target.value)}
                className="w-full px-3 py-2 bg-[#0B0F17] border border-slate-700 focus:border-emerald-500 rounded-md text-sm font-mono text-white focus:outline-none"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="anchor-usd" className="block text-xs text-slate-300">
                Target USD Price
              </label>
              <input
                id="anchor-usd"
                type="number"
                step="any"
                min="0.000001"
                value={numericUsdPrice}
                onChange={(e) => handleUsdPriceChange(e.target.value)}
                className="w-full px-3 py-2 bg-[#0B0F17] border border-slate-700 focus:border-emerald-500 rounded-md text-sm font-mono text-white focus:outline-none"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="hbar-usd-rate" className="block text-xs text-slate-300">
                HBAR / USD Rate
              </label>
              <input
                id="hbar-usd-rate"
                type="number"
                step="any"
                min="0.001"
                value={hbarUsdRate}
                onChange={(e) => setHbarUsdRate(e.target.value)}
                className="w-full px-3 py-2 bg-[#0B0F17] border border-slate-700 focus:border-emerald-500 rounded-md text-sm font-mono text-white focus:outline-none"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="target-fdv" className="block text-xs text-slate-300">
                Target FDV (USD)
              </label>
              <input
                id="target-fdv"
                type="number"
                step="any"
                disabled={normalizedSupply <= 0}
                value={impliedFdvUsd > 0 ? Math.round(impliedFdvUsd) : ''}
                onChange={(e) => handleFdvChange(e.target.value)}
                placeholder={normalizedSupply > 0 ? 'FDV' : 'Supply 0'}
                className="w-full px-3 py-2 bg-[#0B0F17] border border-slate-700 focus:border-emerald-500 rounded-md text-sm font-mono text-white focus:outline-none disabled:opacity-50"
              />
            </div>
          </div>

          {/* Ladder Parameters */}
          <div className="pt-2 border-t border-slate-800 space-y-4">
            <h3 className="text-xs font-semibold text-slate-300">
              Order Book Ladder Parameters
            </h3>

            <div className="grid grid-cols-3 gap-2">
              {(['linear', 'exponential', 'bonding'] as CurveMode[]).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setCurveMode(mode)}
                  className={`py-2 text-xs font-medium rounded-md border transition-colors capitalize cursor-pointer ${
                    curveMode === mode
                      ? 'bg-emerald-500/15 border-emerald-500 text-emerald-300'
                      : 'bg-[#0B0F17] border-slate-800 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {mode}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label htmlFor="spread-pct" className="block text-xs text-slate-300">
                  Bid/Ask Spread (%)
                </label>
                <input
                  id="spread-pct"
                  type="number"
                  step="0.1"
                  min="0"
                  max="50"
                  value={spreadPct}
                  onChange={(e) => setSpreadPct(e.target.value)}
                  className="w-full px-3 py-2 bg-[#0B0F17] border border-slate-700 rounded-md text-sm font-mono text-white focus:outline-none"
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="step-pct" className="block text-xs text-slate-300">
                  Step Interval (%)
                </label>
                <input
                  id="step-pct"
                  type="number"
                  step="0.1"
                  min="0.1"
                  max="25"
                  value={stepPct}
                  onChange={(e) => setStepPct(e.target.value)}
                  className="w-full px-3 py-2 bg-[#0B0F17] border border-slate-700 rounded-md text-sm font-mono text-white focus:outline-none"
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="ladder-levels" className="block text-xs text-slate-300">
                  Rungs Per Side ({levels})
                </label>
                <input
                  id="ladder-levels"
                  type="range"
                  min={1}
                  max={10}
                  value={levels}
                  onChange={(e) => setLevels(Number(e.target.value))}
                  className="w-full accent-emerald-400 mt-2"
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="base-size" className="block text-xs text-slate-300">
                  Base Size ({selectedToken.symbol})
                </label>
                <input
                  id="base-size"
                  type="number"
                  step="any"
                  min="0.01"
                  value={baseOrderSize}
                  onChange={(e) => setBaseOrderSize(e.target.value)}
                  className="w-full px-3 py-2 bg-[#0B0F17] border border-slate-700 rounded-md text-sm font-mono text-white focus:outline-none"
                />
              </div>
            </div>

            <div className="flex items-center gap-6 pt-1 text-xs text-slate-300">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={publishBids}
                  onChange={(e) => setPublishBids(e.target.checked)}
                  className="accent-emerald-400"
                />
                Publish Buy Bids ({formatNumber(requiredHbar, 2)} HBAR)
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={publishAsks}
                  onChange={(e) => setPublishAsks(e.target.checked)}
                  className="accent-rose-400"
                />
                Publish Sell Asks ({formatNumber(requiredTokens, 2)} {selectedToken.symbol})
              </label>
            </div>
          </div>

          {feedback && (
            <div
              className={`p-3 text-xs rounded-md border ${
                feedback.type === 'ok'
                  ? 'bg-emerald-950/40 border-emerald-800 text-emerald-300'
                  : 'bg-rose-950/40 border-rose-900 text-rose-300'
              }`}
            >
              {feedback.text}
            </div>
          )}

          {!currentUid ? (
            <button
              type="button"
              onClick={() => void onSignIn()}
              className="w-full py-2.5 text-sm font-semibold bg-emerald-400 hover:bg-emerald-300 text-slate-950 rounded-md transition-colors cursor-pointer"
            >
              Connect Account to Publish Prices
            </button>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handlePublish(false)}
                className="py-2.5 px-3 text-xs font-semibold text-slate-100 bg-[#0B0F17] hover:bg-slate-800 border border-slate-700 rounded-md transition-colors cursor-pointer disabled:opacity-50"
              >
                Set Reference Price Only
              </button>
              <button
                type="button"
                disabled={busy || (!publishBids && !publishAsks)}
                onClick={() => void handlePublish(true)}
                className="py-2.5 px-3 text-xs font-semibold text-slate-950 bg-emerald-400 hover:bg-emerald-300 rounded-md transition-colors cursor-pointer disabled:opacity-50"
              >
                {busy ? 'Publishing...' : 'Set Price & Publish Orders'}
              </button>
            </div>
          )}
        </div>

        {/* Right: Visual Curve & Generated Ladder Table */}
        <div className="lg:col-span-7 space-y-5">
          <div className="bg-[#111722] border border-slate-800 rounded-lg p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-display font-semibold text-white">
                Simulated Liquidity Curve
              </h2>
              <div className="text-xs font-mono text-slate-400">
                Anchor: {formatNumber(numericAnchorHbar, 5)} HBAR (${formatNumber(numericUsdPrice, 4)})
                {wallet && (
                  <>
                    {' '}
                    · Escrow: {formatNumber(wallet.hbarBalance, 2)} HBAR /{' '}
                    {formatNumber(wallet.tokenBalances?.[selectedToken.id] ?? 0, 2)}{' '}
                    {selectedToken.symbol}
                  </>
                )}
              </div>
            </div>

            <svg viewBox={`0 0 ${chartW} ${chartH}`} className="w-full h-[190px]">
              <line
                x1={20}
                x2={chartW - 20}
                y1={chartH - 24}
                y2={chartH - 24}
                stroke="#1e293b"
              />
              {(() => {
                const anchorX =
                  24 + ((numericAnchorHbar - minPrice) / priceSpan) * (chartW - 48);
                return (
                  <g>
                    <line
                      x1={anchorX}
                      x2={anchorX}
                      y1={16}
                      y2={chartH - 24}
                      stroke="#64748b"
                      strokeDasharray="4 4"
                    />
                    <text
                      x={anchorX}
                      y={12}
                      textAnchor="middle"
                      className="fill-slate-300 text-[10px] font-mono"
                    >
                      Anchor {formatNumber(numericAnchorHbar, 4)}
                    </text>
                  </g>
                );
              })()}
              {allQuotes.map((q, idx) => {
                const x = 24 + ((q.priceHbar - minPrice) / priceSpan) * (chartW - 48);
                const barH = Math.max(8, (q.amount / maxAmount) * (chartH - 52));
                const y = chartH - 24 - barH;
                const enabled = q.side === 'buy' ? publishBids : publishAsks;
                return (
                  <rect
                    key={`${q.side}-${idx}`}
                    x={x - 6}
                    y={y}
                    width={12}
                    height={barH}
                    rx={2}
                    fill={q.side === 'buy' ? '#10b981' : '#f43f5e'}
                    opacity={enabled ? 0.85 : 0.2}
                  />
                );
              })}
            </svg>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {/* Bid Ladder Table */}
            <div className="bg-[#111722] border border-slate-800 rounded-lg overflow-hidden">
              <div className="px-4 py-2.5 border-b border-slate-800 flex items-center justify-between">
                <span className="text-xs font-semibold text-emerald-400">
                  Planned Buy Bids
                </span>
                <span className="text-xs font-mono text-slate-400">
                  {formatNumber(requiredHbar, 2)} HBAR
                </span>
              </div>
              <table className="w-full text-xs font-mono">
                <thead>
                  <tr className="border-b border-slate-800/80 text-[11px] text-slate-400">
                    <th className="py-2 px-3 text-left font-normal">Price</th>
                    <th className="py-2 px-3 text-right font-normal">Size</th>
                    <th className="py-2 px-3 text-right font-normal">HBAR</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/50">
                  {ladder.bids.map((b) => (
                    <tr key={b.level}>
                      <td className="py-1.5 px-3 text-emerald-400">{formatNumber(b.priceHbar, 5)}</td>
                      <td className="py-1.5 px-3 text-right text-slate-200">{formatNumber(b.amount, 2)}</td>
                      <td className="py-1.5 px-3 text-right text-slate-400">{formatNumber(b.totalHbar, 2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Ask Ladder Table */}
            <div className="bg-[#111722] border border-slate-800 rounded-lg overflow-hidden">
              <div className="px-4 py-2.5 border-b border-slate-800 flex items-center justify-between">
                <span className="text-xs font-semibold text-rose-400">
                  Planned Sell Asks
                </span>
                <span className="text-xs font-mono text-slate-400">
                  {formatNumber(requiredTokens, 2)} {selectedToken.symbol}
                </span>
              </div>
              <table className="w-full text-xs font-mono">
                <thead>
                  <tr className="border-b border-slate-800/80 text-[11px] text-slate-400">
                    <th className="py-2 px-3 text-left font-normal">Price</th>
                    <th className="py-2 px-3 text-right font-normal">Size</th>
                    <th className="py-2 px-3 text-right font-normal">HBAR</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/50">
                  {ladder.asks.map((a) => (
                    <tr key={a.level}>
                      <td className="py-1.5 px-3 text-rose-400">{formatNumber(a.priceHbar, 5)}</td>
                      <td className="py-1.5 px-3 text-right text-slate-200">{formatNumber(a.amount, 2)}</td>
                      <td className="py-1.5 px-3 text-right text-slate-400">{formatNumber(a.totalHbar, 2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
