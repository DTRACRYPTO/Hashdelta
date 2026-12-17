import {
  Activity,
  Bot,
  Pause,
  Play,
  RefreshCw,
  ShieldCheck,
  TrendingUp,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  buildMarketContext,
  requestAutoTradeSignal,
  type AutoTradeSignal,
} from '../lib/tradingAssistantClient';
import {
  formatNumber,
  roundNum,
  type AutoTradeStrategy,
  type DexWallet,
  type ExecutedTrade,
  type HederaToken,
  type LimitOrder,
} from '../types/dex';

interface AutoTradeDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  token: HederaToken;
  orders: LimitOrder[];
  trades: ExecutedTrade[];
  wallet: DexWallet | null;
  currentUid: string | null;
  strategy: AutoTradeStrategy | null;
  onOpenConnect: () => void;
  captureChartPng: () => Promise<string | null>;
  onSaveStrategy: (params: {
    token: HederaToken;
    allocatedHbar: number;
    minReturnPct: number;
    maxOrderHbar: number;
    status: 'active' | 'paused';
    lastActionNote: string;
  }) => Promise<string>;
  onExecuteCycle: (params: {
    token: HederaToken;
    orders: LimitOrder[];
    mode: 'enter_buy' | 'take_profit_sell';
    entryPriceHbar: number;
    spendHbar: number;
    minReturnPct: number;
    note: string;
  }) => Promise<{
    outcome:
      | 'filled_entry'
      | 'posted_entry_bid'
      | 'filled_take_profit'
      | 'posted_take_profit_ask';
    executedPriceHbar: number;
    amountTokens: number;
    totalHbar: number;
  }>;
  onOpenContracts: () => void;
}

const RETURN_PRESETS = [3, 5, 7.5, 10];

export function AutoTradeDrawer({
  isOpen,
  onClose,
  token,
  orders,
  trades,
  wallet,
  currentUid,
  strategy,
  onOpenConnect,
  captureChartPng,
  onSaveStrategy,
  onExecuteCycle,
  onOpenContracts,
}: AutoTradeDrawerProps) {
  const [minReturnPct, setMinReturnPct] = useState<number>(strategy?.minReturnPct ?? 5);
  const [allocatedHbarStr, setAllocatedHbarStr] = useState<string>(
    String(strategy?.allocatedHbar ?? 100)
  );
  const [maxOrderHbarStr, setMaxOrderHbarStr] = useState<string>(
    String(strategy?.maxOrderHbar ?? 25)
  );
  const [status, setStatus] = useState<'active' | 'paused'>(
    strategy?.status ?? 'paused'
  );

  const [saving, setSaving] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [executing, setExecuting] = useState(false);
  const [autoLoopOn, setAutoLoopOn] = useState(false);
  const [signal, setSignal] = useState<AutoTradeSignal | null>(null);
  const [signalTimestamp, setSignalTimestamp] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );

  const busyRef = useRef(false);

  // Sync form defaults when selected token or loaded strategy changes
  useEffect(() => {
    setMinReturnPct(strategy?.minReturnPct ?? 5);
    setAllocatedHbarStr(String(strategy?.allocatedHbar ?? 100));
    setMaxOrderHbarStr(String(strategy?.maxOrderHbar ?? 25));
    setStatus(strategy?.status ?? 'paused');
    setSignal(null);
    setSignalTimestamp(null);
    setFeedback(null);
  }, [token.id, strategy?.id]);

  // Keep status synced if updated externally in Firestore
  useEffect(() => {
    if (strategy?.status) {
      setStatus(strategy.status);
    }
  }, [strategy?.status]);

  const marketContext = useMemo(
    () => buildMarketContext({ token, orders, trades }),
    [token, orders, trades]
  );

  const positionTokens = strategy?.positionTokens ?? 0;
  const entryPriceHbar = strategy?.entryPriceHbar ?? 0;
  const armedTargetSellPrice =
    entryPriceHbar > 0
      ? roundNum(entryPriceHbar * (1 + minReturnPct / 100), 6)
      : roundNum(token.referencePriceHbar * (1 + minReturnPct / 100), 6);

  const escrowHbar = wallet?.hbarBalance ?? 0;
  const escrowToken = wallet?.tokenBalances?.[token.id] ?? 0;

  const handleAnalyzeSignal = useCallback(async (): Promise<AutoTradeSignal | null> => {
    setAnalyzing(true);
    setFeedback(null);
    try {
      const chartImageBase64 = await captureChartPng();
      const maxOrder = Math.max(1, Number(maxOrderHbarStr) || 25);
      const res = await requestAutoTradeSignal({
        marketContext,
        chartImageBase64,
        minReturnPct,
        maxOrderHbar: maxOrder,
        positionTokens,
        entryPriceHbar,
      });
      setSignal(res.signal);
      setSignalTimestamp(new Date(res.generatedAtIso).toLocaleTimeString());
      return res.signal;
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to fetch AI signal.',
      });
      return null;
    } finally {
      setAnalyzing(false);
    }
  }, [
    captureChartPng,
    entryPriceHbar,
    marketContext,
    maxOrderHbarStr,
    minReturnPct,
    positionTokens,
  ]);

  const handleSaveConfig = async (nextStatus: 'active' | 'paused' = status) => {
    if (!currentUid) {
      onOpenConnect();
      return;
    }
    const allocatedHbar = Math.max(0, Number(allocatedHbarStr) || 0);
    const maxOrderHbar = Math.max(1, Number(maxOrderHbarStr) || 25);
    setSaving(true);
    setFeedback(null);
    try {
      await onSaveStrategy({
        token,
        allocatedHbar,
        minReturnPct,
        maxOrderHbar,
        status: nextStatus,
        lastActionNote: `Configured +${minReturnPct}% min return floor (max ${maxOrderHbar} HBAR/cycle, ${nextStatus}).`,
      });
      setStatus(nextStatus);
      setFeedback({
        type: 'ok',
        text: `Strategy saved (${nextStatus === 'active' ? 'Active' : 'Paused'}, min take-profit +${minReturnPct}%).`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to save strategy.',
      });
    } finally {
      setSaving(false);
    }
  };

  const runSingleAiCycle = useCallback(
    async (explicitMode?: 'enter_buy' | 'take_profit_sell') => {
      if (!currentUid) {
        onOpenConnect();
        return;
      }
      if (busyRef.current) return;
      busyRef.current = true;
      setExecuting(true);
      setFeedback(null);

      try {
        const allocatedHbar = Math.max(0, Number(allocatedHbarStr) || 0);
        const maxOrderHbar = Math.max(1, Number(maxOrderHbarStr) || 25);

        if (!strategy) {
          await onSaveStrategy({
            token,
            allocatedHbar,
            minReturnPct,
            maxOrderHbar,
            status: 'active',
            lastActionNote: `Initialized Auto-Trade vault (+${minReturnPct}% min target).`,
          });
          setStatus('active');
        }

        const latestSignal = signal ?? (await handleAnalyzeSignal());
        if (!latestSignal) return;

        let chosenMode: 'enter_buy' | 'take_profit_sell' | null = explicitMode ?? null;
        if (!chosenMode) {
          if (latestSignal.recommendedAction === 'hold_wait') {
            setFeedback({
              type: 'ok',
              text: `AI Signal: HOLD/WAIT (${latestSignal.confidencePct}% confidence) — ${latestSignal.rationale}`,
            });
            return;
          }
          chosenMode = latestSignal.recommendedAction;
        }

        if (chosenMode === 'enter_buy') {
          const spend = Math.min(
            maxOrderHbar,
            Math.max(1, latestSignal.suggestedSpendHbar || maxOrderHbar),
            escrowHbar
          );
          if (spend < 1) {
            throw new Error(
              'Insufficient HBAR in HashDelta escrow to fund an AI buy cycle. Deposit HBAR first.'
            );
          }
          const result = await onExecuteCycle({
            token,
            orders,
            mode: 'enter_buy',
            entryPriceHbar: latestSignal.suggestedEntryHbar,
            spendHbar: spend,
            minReturnPct,
            note: latestSignal.rationale,
          });
          setFeedback({
            type: 'ok',
            text:
              result.outcome === 'filled_entry'
                ? `Auto-Entry filled ${formatNumber(result.amountTokens, 3)} ${token.symbol} @ ${formatNumber(result.executedPriceHbar, 6)} HBAR (+${minReturnPct}% exit armed).`
                : `Posted resting AI Buy Limit: ${formatNumber(result.amountTokens, 3)} ${token.symbol} @ ${formatNumber(result.executedPriceHbar, 6)} HBAR.`,
          });
        } else {
          if (positionTokens <= 0 && escrowToken <= 0) {
            throw new Error(
              `No ${token.symbol} position held for a +${minReturnPct}% take-profit exit yet.`
            );
          }
          const basisPrice =
            entryPriceHbar > 0 ? entryPriceHbar : latestSignal.suggestedEntryHbar;
          const result = await onExecuteCycle({
            token,
            orders,
            mode: 'take_profit_sell',
            entryPriceHbar: basisPrice,
            spendHbar: maxOrderHbar,
            minReturnPct,
            note: latestSignal.rationale,
          });
          setFeedback({
            type: 'ok',
            text:
              result.outcome === 'filled_take_profit'
                ? `Take-Profit Exit filled ${formatNumber(result.amountTokens, 3)} ${token.symbol} @ ${formatNumber(result.executedPriceHbar, 6)} HBAR (>= +${minReturnPct}%).`
                : `Armed Take-Profit Limit Ask @ ${formatNumber(result.executedPriceHbar, 6)} HBAR (+${minReturnPct}% min return).`,
          });
        }
      } catch (err) {
        setFeedback({
          type: 'err',
          text: err instanceof Error ? err.message : 'Auto-Trade cycle failed.',
        });
      } finally {
        busyRef.current = false;
        setExecuting(false);
      }
    },
    [
      allocatedHbarStr,
      currentUid,
      entryPriceHbar,
      escrowHbar,
      escrowToken,
      handleAnalyzeSignal,
      maxOrderHbarStr,
      minReturnPct,
      onExecuteCycle,
      onOpenConnect,
      onSaveStrategy,
      orders,
      positionTokens,
      signal,
      strategy,
      token,
    ]
  );

  // Automated 30-second execution loop when enabled & active
  useEffect(() => {
    if (!isOpen || !autoLoopOn || status !== 'active' || !currentUid) return;
    const timer = window.setInterval(() => {
      void runSingleAiCycle();
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [isOpen, autoLoopOn, status, currentUid, runSingleAiCycle]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/65 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-label="AI Auto-Trade and Auto-Invest Engine"
    >
      <div className="w-full max-w-xl h-full bg-[#0E131B] border-l border-slate-800 flex flex-col shadow-2xl overflow-hidden">
        {/* Drawer Header */}
        <div className="px-4 py-3 border-b border-slate-800 bg-[#141923] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-7 h-7 rounded bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center shrink-0">
              <TrendingUp className="w-4 h-4 text-emerald-400" />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-display font-bold text-white truncate">
                AI Auto-Trade &amp; Auto-Invest · {token.symbol}/HBAR
              </div>
              <div className="text-[11px] font-mono text-slate-400 truncate">
                {token.hederaTokenId} · AutoInvestVault.sol (+3% to +10% floor)
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              setAutoLoopOn(false);
              onClose();
            }}
            aria-label="Close AI Auto-Trade drawer"
            className="p-1.5 text-slate-400 hover:text-white rounded hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {/* Position & Realized Return Telemetry */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <div className="bg-[#141923] border border-slate-800 rounded p-2.5">
              <div className="text-[10px] uppercase tracking-wider text-slate-400">
                Position Held
              </div>
              <div className="text-xs font-mono font-semibold text-white tabular-nums mt-0.5">
                {formatNumber(positionTokens, 3)} {token.symbol}
              </div>
            </div>
            <div className="bg-[#141923] border border-slate-800 rounded p-2.5">
              <div className="text-[10px] uppercase tracking-wider text-slate-400">
                Armed +{minReturnPct}% Exit
              </div>
              <div className="text-xs font-mono font-semibold text-emerald-400 tabular-nums mt-0.5">
                {formatNumber(armedTargetSellPrice, 6)} HBAR
              </div>
            </div>
            <div className="bg-[#141923] border border-slate-800 rounded p-2.5">
              <div className="text-[10px] uppercase tracking-wider text-slate-400">
                Realized Profit
              </div>
              <div className="text-xs font-mono font-semibold text-emerald-300 tabular-nums mt-0.5">
                +{formatNumber(strategy?.realizedProfitHbar ?? 0, 4)} HBAR
              </div>
            </div>
            <div className="bg-[#141923] border border-slate-800 rounded p-2.5">
              <div className="text-[10px] uppercase tracking-wider text-slate-400">
                Cycles Done
              </div>
              <div className="text-xs font-mono font-semibold text-slate-200 tabular-nums mt-0.5">
                {strategy?.cyclesCompleted ?? 0}
              </div>
            </div>
          </div>

          {/* 3%–10% Minimum Return Contract Guard Configuration */}
          <div className="bg-[#141923] border border-slate-800 rounded p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-400" />
                <h3 className="text-xs font-display font-semibold text-white">
                  Minimum Target Return Parameter (3% – 10%)
                </h3>
              </div>
              <span className="text-xs font-mono font-bold text-emerald-400 tabular-nums">
                +{minReturnPct}% min take-profit
              </span>
            </div>

            <div className="space-y-2">
              <input
                type="range"
                min={3}
                max={10}
                step={0.5}
                value={minReturnPct}
                onChange={(e) => setMinReturnPct(Number(e.target.value))}
                aria-label="Minimum target return percentage"
                className="w-full accent-emerald-400 cursor-pointer"
              />
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  {RETURN_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setMinReturnPct(preset)}
                      className={`px-2 py-0.5 text-[11px] font-mono rounded border cursor-pointer ${
                        minReturnPct === preset
                          ? 'bg-emerald-500/20 border-emerald-500 text-emerald-300'
                          : 'bg-[#0E131B] border-slate-700 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      +{preset}%
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={onOpenContracts}
                  className="text-[11px] text-emerald-400 hover:text-emerald-300 underline cursor-pointer"
                >
                  Inspect AutoInvestVault.sol
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 pt-1">
              <div>
                <label
                  htmlFor="ai-alloc-hbar"
                  className="block text-[11px] text-slate-400 mb-1"
                >
                  Allocated Budget (HBAR)
                </label>
                <input
                  id="ai-alloc-hbar"
                  type="number"
                  min={1}
                  step="any"
                  value={allocatedHbarStr}
                  onChange={(e) => setAllocatedHbarStr(e.target.value)}
                  className="w-full px-2.5 py-1.5 bg-[#0E131B] border border-slate-700 rounded text-xs font-mono text-white tabular-nums focus:outline-none focus:border-emerald-500"
                />
              </div>
              <div>
                <label
                  htmlFor="ai-max-cycle"
                  className="block text-[11px] text-slate-400 mb-1"
                >
                  Max Per Cycle (HBAR)
                </label>
                <input
                  id="ai-max-cycle"
                  type="number"
                  min={1}
                  step="any"
                  value={maxOrderHbarStr}
                  onChange={(e) => setMaxOrderHbarStr(e.target.value)}
                  className="w-full px-2.5 py-1.5 bg-[#0E131B] border border-slate-700 rounded text-xs font-mono text-white tabular-nums focus:outline-none focus:border-emerald-500"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-800/80">
              <div className="text-[11px] font-mono text-slate-400">
                Escrow Ready:{' '}
                <span className="text-slate-200">{formatNumber(escrowHbar, 2)} HBAR</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() =>
                    void handleSaveConfig(status === 'active' ? 'paused' : 'active')
                  }
                  className={`px-2.5 py-1 text-[11px] font-medium rounded border cursor-pointer ${
                    status === 'active'
                      ? 'bg-emerald-950/60 border-emerald-700 text-emerald-300'
                      : 'bg-[#0E131B] border-slate-700 text-slate-300'
                  }`}
                >
                  {status === 'active' ? 'Vault: Active' : 'Vault: Paused'}
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSaveConfig(status)}
                  className="px-3 py-1 text-[11px] font-semibold bg-slate-700 hover:bg-slate-600 text-white rounded cursor-pointer disabled:opacity-50"
                >
                  {saving ? 'Saving...' : 'Save Settings'}
                </button>
              </div>
            </div>
          </div>

          {/* Live AI Chart & Order-Book Signal Engine */}
          <div className="bg-[#141923] border border-slate-800 rounded p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Bot className="w-4 h-4 text-emerald-400" />
                <h3 className="text-xs font-display font-semibold text-white">
                  AI Entry &amp; Take-Profit Engine
                </h3>
              </div>
              <button
                type="button"
                disabled={analyzing}
                onClick={() => void handleAnalyzeSignal()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium bg-[#0E131B] hover:bg-slate-800 text-emerald-300 border border-slate-700 rounded cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3 h-3 ${analyzing ? 'animate-spin' : ''}`} />
                {analyzing ? 'Scanning Chart...' : 'Analyze Chart Signal'}
              </button>
            </div>

            {signal ? (
              <div className="bg-[#0E131B] border border-slate-800 rounded p-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-mono font-bold text-white uppercase">
                      {signal.recommendedAction.replace(/_/g, ' ')}
                    </span>
                    <span className="text-[11px] font-mono text-emerald-400 tabular-nums">
                      Confidence: {signal.confidencePct}%
                    </span>
                  </div>
                  {signalTimestamp && (
                    <span className="text-[10px] font-mono text-slate-500">
                      {signalTimestamp}
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-3 gap-2 text-[11px] font-mono tabular-nums">
                  <div>
                    <div className="text-slate-500">Entry Target</div>
                    <div className="text-slate-200">
                      {formatNumber(signal.suggestedEntryHbar, 6)}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Take-Profit Ask</div>
                    <div className="text-emerald-400">
                      {formatNumber(signal.targetTakeProfitHbar, 6)}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Target Return</div>
                    <div className="text-emerald-300">
                      +{formatNumber(signal.projectedReturnPct, 2)}%
                    </div>
                  </div>
                </div>

                <p className="text-xs text-slate-300 leading-relaxed">
                  {signal.rationale}
                </p>
                <p className="text-[11px] text-amber-300/90 leading-relaxed">
                  Risk notice: {signal.riskCaution}
                </p>
              </div>
            ) : (
              <div className="bg-[#0E131B] border border-slate-800 rounded p-3 text-xs text-slate-400">
                Click <span className="text-slate-200 font-medium">Analyze Chart Signal</span> or{' '}
                <span className="text-slate-200 font-medium">Run One AI Cycle</span> to snapshot
                the live order-book &amp; depth chart and calculate an entry +{' '}
                <span className="text-emerald-400 font-mono">+{minReturnPct}%</span> minimum
                take-profit limit plan.
              </div>
            )}

            {/* Execution Action Row */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
              <button
                type="button"
                disabled={executing || analyzing}
                onClick={() => void runSingleAiCycle()}
                className="px-3 py-2 text-xs font-semibold bg-emerald-500 hover:bg-emerald-400 text-slate-950 rounded cursor-pointer disabled:opacity-50"
              >
                {!currentUid
                  ? 'Connect to Run'
                  : executing
                    ? 'Executing...'
                    : 'Run One AI Cycle'}
              </button>

              <button
                type="button"
                disabled={executing || analyzing || (positionTokens <= 0 && escrowToken <= 0)}
                onClick={() => void runSingleAiCycle('take_profit_sell')}
                className="px-3 py-2 text-xs font-medium bg-[#0E131B] hover:bg-slate-800 text-emerald-300 border border-emerald-800/70 rounded cursor-pointer disabled:opacity-40"
              >
                Arm +{minReturnPct}% Exit
              </button>

              <button
                type="button"
                disabled={!currentUid}
                onClick={() => {
                  if (status !== 'active') {
                    void handleSaveConfig('active');
                  }
                  setAutoLoopOn((prev) => !prev);
                }}
                className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded border cursor-pointer disabled:opacity-40 ${
                  autoLoopOn
                    ? 'bg-rose-950/60 border-rose-700 text-rose-200'
                    : 'bg-[#0E131B] border-slate-700 text-slate-200 hover:bg-slate-800'
                }`}
              >
                {autoLoopOn ? (
                  <>
                    <Pause className="w-3.5 h-3.5" />
                    Stop Auto Loop
                  </>
                ) : (
                  <>
                    <Play className="w-3.5 h-3.5" />
                    Auto Loop (30s)
                  </>
                )}
              </button>
            </div>
          </div>

          {feedback && (
            <div
              className={`p-3 rounded border text-xs ${
                feedback.type === 'ok'
                  ? 'bg-emerald-950/40 border-emerald-800 text-emerald-200'
                  : 'bg-rose-950/40 border-rose-900 text-rose-200'
              }`}
            >
              {feedback.text}
            </div>
          )}

          {/* Last Strategy Event + Honest Safeguard Notice */}
          <div className="bg-[#111620] border border-slate-800 rounded p-3 space-y-1.5 text-[11px] text-slate-400">
            <div className="flex items-center gap-1.5 text-slate-300 font-medium">
              <Activity className="w-3.5 h-3.5 text-emerald-400" />
              Last Vault Status
            </div>
            <p className="font-mono text-slate-300">
              {strategy?.lastActionNote || 'No cycles executed yet for this pair.'}
            </p>
            <p className="text-slate-500 leading-relaxed pt-1 border-t border-slate-800/80">
              Smart-contract enforcement: <span className="font-mono">AutoInvestVault.sol</span>{' '}
              rejects any automated exit below your configured{' '}
              <span className="font-mono">+{minReturnPct}%</span> threshold and gives you a
              unilateral WOTS+ owner withdrawal hatch. Market fills depend on order-book demand;
              returns are never guaranteed if token prices decline.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
