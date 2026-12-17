import { ArrowUpRight, Bot, Search, SlidersHorizontal, TrendingUp, X } from 'lucide-react';
import { useCallback, useMemo, useRef, useState } from 'react';
import { captureSvgChartAsPngBase64 } from '../lib/chartSnapshot';
import type { ConnectedHederaWallet } from '../lib/hederaWallets';
import {
  formatNumber,
  roundNum,
  type AutoTradeStrategy,
  type DexWallet,
  type ExecutedTrade,
  type HederaToken,
  type LimitOrder,
  type OrderSide,
  type PremiumPass,
} from '../types/dex';
import { AutoTradeDrawer } from './AutoTradeDrawer';
import { DepthAndPriceChart } from './DepthAndPriceChart';
import { OrderBookPanel } from './OrderBookPanel';
import { TradingGptDrawer } from './TradingGptDrawer';

interface TradeTerminalProps {
  tokens: HederaToken[];
  selectedToken: HederaToken | null;
  onSelectTokenId: (tokenDocId: string) => void;
  orders: LimitOrder[];
  trades: ExecutedTrade[];
  wallet: DexWallet | null;
  connectedWallet: ConnectedHederaWallet | null;
  currentUid: string | null;
  isPublicPreview: boolean;
  onOpenConnect: () => void;
  onPlaceOrder: (params: {
    token: HederaToken;
    side: OrderSide;
    priceHbar: number;
    amount: number;
  }) => Promise<void>;
  onCancelOrder: (order: LimitOrder) => Promise<void>;
  onSelectOrderToFill: (order: LimitOrder) => void;
  onQuickEscrowMove: (params: {
    hbarDelta?: number;
    tokenDocId?: string;
    tokenDelta?: number;
  }) => Promise<void>;
  onSeedStarterMarkets: () => Promise<void>;
  premiumPass: PremiumPass | null;
  onUnlockPremiumViaEscrow: () => Promise<void>;
  autoStrategies: AutoTradeStrategy[];
  onSaveAutoStrategy: (params: {
    token: HederaToken;
    allocatedHbar: number;
    minReturnPct: number;
    maxOrderHbar: number;
    status: 'active' | 'paused';
    lastActionNote: string;
  }) => Promise<string>;
  onExecuteAutoCycle: (params: {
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
  onNavigate: (tab: 'price-desk' | 'list-token' | 'balances' | 'contracts') => void;
}

export function TradeTerminal({
  tokens,
  selectedToken,
  onSelectTokenId,
  orders,
  trades,
  wallet,
  connectedWallet,
  currentUid,
  isPublicPreview,
  onOpenConnect,
  onPlaceOrder,
  onCancelOrder,
  onSelectOrderToFill,
  onQuickEscrowMove,
  onSeedStarterMarkets,
  premiumPass,
  onUnlockPremiumViaEscrow,
  autoStrategies,
  onSaveAutoStrategy,
  onExecuteAutoCycle,
  onNavigate,
}: TradeTerminalProps) {
  const [tokenQuery, setTokenQuery] = useState('');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [gptOpen, setGptOpen] = useState(false);
  const [autoTradeOpen, setAutoTradeOpen] = useState(false);
  const chartSvgRef = useRef<SVGSVGElement | null>(null);

  const captureChartPng = useCallback(async () => {
    return captureSvgChartAsPngBase64(chartSvgRef.current);
  }, []);

  // Classic ForkDelta Balance Panel state
  const [balanceAction, setBalanceAction] = useState<'deposit' | 'withdraw'>('deposit');
  const [balanceAsset, setBalanceAsset] = useState<'token' | 'hbar'>('hbar');
  const [balanceAmountStr, setBalanceAmountStr] = useState('250');
  const [balanceBusy, setBalanceBusy] = useState(false);
  const [balanceNotice, setBalanceNotice] = useState<string | null>(null);

  // Classic ForkDelta New Order state
  const [side, setSide] = useState<OrderSide>('buy');
  const [priceStr, setPriceStr] = useState('');
  const [amountStr, setAmountStr] = useState('');
  const [expiresBlocks, setExpiresBlocks] = useState('10000');
  const [submitting, setSubmitting] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Bottom-right ForkDelta Ledger tabs
  const [ledgerTab, setLedgerTab] = useState<'trades' | 'my-orders' | 'my-trades'>('trades');

  const filteredTokens = useMemo(() => {
    const q = tokenQuery.trim().toLowerCase();
    if (!q) return tokens;
    return tokens.filter(
      (t) =>
        t.symbol.toLowerCase().includes(q) ||
        t.name.toLowerCase().includes(q) ||
        t.hederaTokenId.toLowerCase().includes(q)
    );
  }, [tokens, tokenQuery]);

  const tokenOrders = useMemo(() => {
    if (!selectedToken) return [];
    return orders.filter((o) => o.tokenDocId === selectedToken.id);
  }, [orders, selectedToken]);

  const tokenTrades = useMemo(() => {
    if (!selectedToken) return [];
    return trades
      .filter((t) => t.tokenDocId === selectedToken.id)
      .sort((a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0));
  }, [trades, selectedToken]);

  const myOpenOrders = useMemo(() => {
    if (!currentUid) return [];
    return orders
      .filter(
        (o) =>
          o.makerUid === currentUid &&
          (o.status === 'open' || o.status === 'partial')
      )
      .sort((a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0));
  }, [orders, currentUid]);

  const myTrades = useMemo(() => {
    if (!currentUid) return [];
    return trades
      .filter((t) => t.makerUid === currentUid || t.takerUid === currentUid)
      .sort((a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0));
  }, [trades, currentUid]);

  const activeTokenStrategy = useMemo(() => {
    if (!selectedToken) return null;
    return autoStrategies.find((s) => s.tokenDocId === selectedToken.id) ?? null;
  }, [autoStrategies, selectedToken]);

  if (!selectedToken) return null;

  const effectivePrice =
    priceStr !== '' ? Number(priceStr) : selectedToken.referencePriceHbar;
  const parsedAmount = Number(amountStr);
  const computedTotal =
    Number.isFinite(effectivePrice) &&
    Number.isFinite(parsedAmount) &&
    effectivePrice > 0 &&
    parsedAmount > 0
      ? roundNum(effectivePrice * parsedAmount, 6)
      : 0;

  const escrowHbar = wallet?.hbarBalance ?? 0;
  const escrowToken = wallet?.tokenBalances?.[selectedToken.id] ?? 0;

  // On-chain Mirror Node balances from connected HashPack / Champagne Wallet
  const walletHbar = connectedWallet?.onChainSnapshot?.hbarBalance ?? 0;
  const walletTokenRaw =
    connectedWallet?.onChainSnapshot?.tokens.find(
      (t) => t.tokenId === selectedToken.hederaTokenId
    )?.balance ?? 0;
  const walletToken =
    selectedToken.decimals > 0
      ? walletTokenRaw / Math.pow(10, Math.min(selectedToken.decimals, 12))
      : walletTokenRaw;

  const handleEscrowAction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUid) {
      onOpenConnect();
      return;
    }
    const val = Number(balanceAmountStr);
    if (!(val > 0)) {
      setBalanceNotice('Enter a positive amount.');
      return;
    }
    const dir = balanceAction === 'deposit' ? 1 : -1;
    setBalanceBusy(true);
    setBalanceNotice(null);
    try {
      if (balanceAsset === 'hbar') {
        await onQuickEscrowMove({ hbarDelta: dir * val });
      } else {
        await onQuickEscrowMove({ tokenDocId: selectedToken.id, tokenDelta: dir * val });
      }
      setBalanceNotice(
        `${balanceAction === 'deposit' ? 'Deposited' : 'Withdrew'} ${formatNumber(val, 4)} ${
          balanceAsset === 'hbar' ? 'HBAR' : selectedToken.symbol
        }.`
      );
    } catch (err) {
      setBalanceNotice(err instanceof Error ? err.message : 'Escrow action failed.');
    } finally {
      setBalanceBusy(false);
    }
  };

  const handlePlaceOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUid) {
      onOpenConnect();
      return;
    }
    const priceToUse =
      priceStr !== '' ? Number(priceStr) : selectedToken.referencePriceHbar;
    const amountToUse = Number(amountStr);
    if (!(priceToUse > 0) || !(amountToUse > 0)) {
      setFeedback({ type: 'err', text: 'Enter a valid price and quantity above 0.' });
      return;
    }
    setSubmitting(true);
    setFeedback(null);
    try {
      await onPlaceOrder({
        token: selectedToken,
        side,
        priceHbar: priceToUse,
        amount: amountToUse,
      });
      setAmountStr('');
      setFeedback({
        type: 'ok',
        text: `Posted ${side.toUpperCase()} order: ${formatNumber(amountToUse, 4)} ${selectedToken.symbol} @ ${formatNumber(priceToUse, 6)} HBAR`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to post limit order.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleSeed = async () => {
    if (!currentUid) {
      onOpenConnect();
      return;
    }
    setSeeding(true);
    try {
      await onSeedStarterMarkets();
    } finally {
      setSeeding(false);
    }
  };

  const lastTrade = tokenTrades[0] ?? null;

  return (
    <div className="max-w-[1440px] mx-auto px-3 sm:px-5 py-3 space-y-3">
      {/* Classic ForkDelta Token Selector & Ticker Bar */}
      <div className="bg-[#141923] border border-slate-800 rounded px-3.5 py-2 flex flex-wrap items-center justify-between gap-3">
        <div className="relative flex flex-wrap items-center gap-4">
          <button
            type="button"
            onClick={() => setPickerOpen((prev) => !prev)}
            className="inline-flex items-center gap-2 px-3 py-1.5 bg-[#0E131B] hover:bg-slate-900 border border-slate-700 rounded text-left transition-colors cursor-pointer"
          >
            <span className="text-xs font-display font-bold text-white whitespace-nowrap">
              {selectedToken.symbol} / HBAR
            </span>
            <span className="text-[11px] font-mono text-slate-400 whitespace-nowrap">
              {selectedToken.hederaTokenId}
            </span>
            <Search className="w-3 h-3 text-slate-400" />
          </button>

          {pickerOpen && (
            <div className="absolute left-0 top-10 z-40 w-80 bg-[#141923] border border-slate-700 rounded shadow-2xl p-2.5 space-y-2">
              <div className="flex items-center gap-2 px-2 py-1.5 bg-[#0E131B] border border-slate-700 rounded">
                <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <input
                  type="text"
                  value={tokenQuery}
                  onChange={(e) => setTokenQuery(e.target.value)}
                  placeholder="Search token symbol or 0.0.x..."
                  className="w-full bg-transparent text-xs text-white placeholder:text-slate-500 focus:outline-none"
                />
              </div>
              <div className="max-h-60 overflow-y-auto divide-y divide-slate-800/70">
                {filteredTokens.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => {
                      onSelectTokenId(t.id);
                      setPriceStr(String(t.referencePriceHbar));
                      setPickerOpen(false);
                    }}
                    className={`w-full px-2.5 py-2 flex items-center justify-between text-left hover:bg-slate-800/60 transition-colors cursor-pointer ${
                      t.id === selectedToken.id ? 'bg-slate-800/50' : ''
                    }`}
                  >
                    <div>
                      <div className="text-xs font-semibold text-white">
                        {t.symbol} · <span className="font-normal text-slate-400">{t.name}</span>
                      </div>
                      <div className="text-[11px] font-mono text-slate-500">
                        {t.hederaTokenId} · {t.network}
                      </div>
                    </div>
                    <div className="text-xs font-mono text-emerald-400">
                      {formatNumber(t.referencePriceHbar, 5)}
                    </div>
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => {
                  setPickerOpen(false);
                  onNavigate('list-token');
                }}
                className="w-full py-1.5 text-xs font-medium text-emerald-400 hover:text-emerald-300 border-t border-slate-800 pt-2 cursor-pointer"
              >
                Self-List Other Token ID
              </button>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3 text-xs font-mono text-slate-400">
            <span>{selectedToken.name}</span>
            <span aria-hidden="true">·</span>
            <span className="text-slate-200">
              Ref: {formatNumber(selectedToken.referencePriceHbar, 6)} HBAR
            </span>
            {lastTrade && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-emerald-400">
                  Last: {formatNumber(lastTrade.priceHbar, 6)} HBAR
                </span>
              </>
            )}
            {isPublicPreview && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-amber-300 font-sans">Public Market View</span>
              </>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {isPublicPreview && (
            <button
              type="button"
              disabled={seeding}
              onClick={() => void handleSeed()}
              className="px-2.5 py-1 text-xs font-medium text-amber-200 bg-[#0E131B] hover:bg-slate-800 border border-amber-800/70 rounded whitespace-nowrap cursor-pointer"
            >
              {seeding ? 'Syncing...' : 'Sync Live Markets'}
            </button>
          )}
          <button
            type="button"
            onClick={() => setAutoTradeOpen(true)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded border whitespace-nowrap cursor-pointer ${
              activeTokenStrategy?.status === 'active'
                ? 'bg-emerald-950/60 border-emerald-500 text-emerald-300'
                : 'bg-[#0E131B] hover:bg-slate-800 border-emerald-800/70 text-emerald-300'
            }`}
          >
            <TrendingUp className="w-3.5 h-3.5" />
            {activeTokenStrategy?.status === 'active'
              ? `Auto-Trade · +${activeTokenStrategy.minReturnPct}%`
              : 'Auto-Trade'}
          </button>
          <button
            type="button"
            onClick={() => setGptOpen(true)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold text-slate-950 bg-emerald-400 hover:bg-emerald-300 rounded whitespace-nowrap cursor-pointer"
          >
            <Bot className="w-3.5 h-3.5" />
            Chart GPT
          </button>
          <button
            type="button"
            onClick={() => onNavigate('price-desk')}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-emerald-300 bg-[#0E131B] hover:bg-slate-800 border border-slate-700 rounded whitespace-nowrap cursor-pointer"
          >
            <SlidersHorizontal className="w-3 h-3" />
            Price Desk
          </button>
          <button
            type="button"
            onClick={() => onNavigate('contracts')}
            className="px-2.5 py-1 text-xs font-medium text-slate-200 bg-[#0E131B] hover:bg-slate-800 border border-slate-700 rounded whitespace-nowrap cursor-pointer"
          >
            Contracts
          </button>
          <button
            type="button"
            onClick={() => onNavigate('list-token')}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-200 bg-[#0E131B] hover:bg-slate-800 border border-slate-700 rounded whitespace-nowrap cursor-pointer"
          >
            List Token
            <ArrowUpRight className="w-3 h-3" />
          </button>
        </div>
      </div>

      {/* ForkDelta / EtherDelta 3-Pane Trading Workstation */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-start">
        {/* PANE 1 (Left): Classic ForkDelta Balance + New Order */}
        <div className="lg:col-span-3 space-y-3">
          {/* Balance Panel */}
          <div className="bg-[#141923] border border-slate-800 rounded overflow-hidden">
            <div className="px-3 py-2 border-b border-slate-800 bg-[#181F2B] flex items-center justify-between">
              <h2 className="text-xs font-display font-semibold text-slate-100">
                Balance
              </h2>
              <button
                type="button"
                onClick={onOpenConnect}
                className="text-[11px] font-mono text-emerald-400 hover:text-emerald-300 cursor-pointer"
              >
                {connectedWallet
                  ? `${connectedWallet.provider === 'champagne' ? 'Champagne' : 'HashPack'} · ${connectedWallet.accountId}`
                  : 'Connect Wallet'}
              </button>
            </div>

            {/* 3-Column ForkDelta Balance Grid: Token | Wallet | HashDelta */}
            <table className="w-full text-[11px] font-mono border-b border-slate-800">
              <thead>
                <tr className="bg-[#111620] text-slate-400 border-b border-slate-800/80">
                  <th className="py-1.5 px-3 text-left font-medium">Token</th>
                  <th className="py-1.5 px-2 text-right font-medium">Wallet</th>
                  <th className="py-1.5 px-3 text-right font-medium">HashDelta</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/50">
                <tr>
                  <td className="py-1.5 px-3 font-semibold text-slate-200">
                    {selectedToken.symbol}
                  </td>
                  <td className="py-1.5 px-2 text-right text-slate-400">
                    {formatNumber(walletToken, 3)}
                  </td>
                  <td className="py-1.5 px-3 text-right text-emerald-400">
                    {formatNumber(escrowToken, 3)}
                  </td>
                </tr>
                <tr>
                  <td className="py-1.5 px-3 font-semibold text-slate-200">HBAR</td>
                  <td className="py-1.5 px-2 text-right text-slate-400">
                    {formatNumber(walletHbar, 3)}
                  </td>
                  <td className="py-1.5 px-3 text-right text-emerald-400">
                    {formatNumber(escrowHbar, 3)}
                  </td>
                </tr>
              </tbody>
            </table>

            {/* Inline Deposit / Withdraw Tabs */}
            <div className="grid grid-cols-2 border-b border-slate-800 text-[11px]">
              <button
                type="button"
                onClick={() => setBalanceAction('deposit')}
                className={`py-1.5 font-medium cursor-pointer ${
                  balanceAction === 'deposit'
                    ? 'bg-[#1D2534] text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Deposit
              </button>
              <button
                type="button"
                onClick={() => setBalanceAction('withdraw')}
                className={`py-1.5 font-medium cursor-pointer ${
                  balanceAction === 'withdraw'
                    ? 'bg-[#1D2534] text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Withdraw
              </button>
            </div>

            <form onSubmit={(e) => void handleEscrowAction(e)} className="p-3 space-y-2">
              <div className="flex gap-1.5">
                <select
                  aria-label="Select escrow asset"
                  value={balanceAsset}
                  onChange={(e) => setBalanceAsset(e.target.value as 'token' | 'hbar')}
                  className="px-2 py-1.5 bg-[#0E131B] border border-slate-700 rounded text-xs font-mono text-white focus:outline-none"
                >
                  <option value="hbar">HBAR</option>
                  <option value="token">{selectedToken.symbol}</option>
                </select>
                <input
                  type="number"
                  step="any"
                  min="0.001"
                  value={balanceAmountStr}
                  onChange={(e) => setBalanceAmountStr(e.target.value)}
                  className="flex-1 min-w-0 px-2.5 py-1.5 bg-[#0E131B] border border-slate-700 rounded text-xs font-mono text-white focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={balanceBusy}
                  className="px-3 py-1.5 text-xs font-semibold bg-slate-700 hover:bg-slate-600 text-white rounded cursor-pointer whitespace-nowrap"
                >
                  {balanceAction === 'deposit' ? 'Deposit' : 'Withdraw'}
                </button>
              </div>
              {balanceNotice && (
                <div className="text-[11px] text-emerald-300">{balanceNotice}</div>
              )}
            </form>
          </div>

          {/* New Order Panel */}
          <div className="bg-[#141923] border border-slate-800 rounded overflow-hidden">
            <div className="px-3 py-2 border-b border-slate-800 bg-[#181F2B] flex items-center justify-between">
              <h2 className="text-xs font-display font-semibold text-slate-100">
                New Order
              </h2>
              <span className="text-[11px] font-mono text-slate-400">
                {selectedToken.symbol}/HBAR
              </span>
            </div>

            <div className="grid grid-cols-2 border-b border-slate-800">
              <button
                type="button"
                onClick={() => setSide('buy')}
                className={`py-2 text-xs font-semibold transition-colors cursor-pointer ${
                  side === 'buy'
                    ? 'bg-emerald-500/15 text-emerald-400 border-b-2 border-emerald-400'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Buy
              </button>
              <button
                type="button"
                onClick={() => setSide('sell')}
                className={`py-2 text-xs font-semibold transition-colors cursor-pointer ${
                  side === 'sell'
                    ? 'bg-rose-500/15 text-rose-400 border-b-2 border-rose-400'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Sell
              </button>
            </div>

            <form onSubmit={(e) => void handlePlaceOrder(e)} className="p-3 space-y-2.5">
              <div className="grid grid-cols-12 items-center gap-2">
                <label htmlFor="fd-amount" className="col-span-5 text-[11px] text-slate-300">
                  Amount ({selectedToken.symbol})
                </label>
                <input
                  id="fd-amount"
                  type="number"
                  step="any"
                  min="0.000001"
                  value={amountStr}
                  onChange={(e) => setAmountStr(e.target.value)}
                  placeholder="0.00"
                  className="col-span-7 px-2.5 py-1.5 bg-[#0E131B] border border-slate-700 focus:border-emerald-500 rounded text-xs font-mono text-white text-right focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-12 items-center gap-2">
                <label htmlFor="fd-price" className="col-span-5 text-[11px] text-slate-300">
                  Price (HBAR)
                </label>
                <input
                  id="fd-price"
                  type="number"
                  step="any"
                  min="0.000001"
                  value={priceStr}
                  onChange={(e) => setPriceStr(e.target.value)}
                  placeholder={String(selectedToken.referencePriceHbar)}
                  className="col-span-7 px-2.5 py-1.5 bg-[#0E131B] border border-slate-700 focus:border-emerald-500 rounded text-xs font-mono text-white text-right focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-12 items-center gap-2">
                <span className="col-span-5 text-[11px] text-slate-400">Total (HBAR)</span>
                <div className="col-span-7 px-2.5 py-1.5 bg-[#0E131B] border border-slate-800 rounded text-xs font-mono text-slate-200 text-right">
                  {formatNumber(computedTotal, 6)}
                </div>
              </div>

              <div className="grid grid-cols-12 items-center gap-2">
                <label htmlFor="fd-expires" className="col-span-5 text-[11px] text-slate-400">
                  Expires (blocks)
                </label>
                <input
                  id="fd-expires"
                  type="number"
                  min="10"
                  value={expiresBlocks}
                  onChange={(e) => setExpiresBlocks(e.target.value)}
                  className="col-span-7 px-2.5 py-1.5 bg-[#0E131B] border border-slate-800 rounded text-xs font-mono text-slate-300 text-right focus:outline-none"
                />
              </div>

              {feedback && (
                <div
                  className={`p-2 text-[11px] rounded border ${
                    feedback.type === 'ok'
                      ? 'bg-emerald-950/40 border-emerald-800 text-emerald-300'
                      : 'bg-rose-950/40 border-rose-900 text-rose-300'
                  }`}
                >
                  {feedback.text}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className={`w-full py-2 text-xs font-semibold rounded transition-colors cursor-pointer disabled:opacity-50 ${
                  side === 'buy'
                    ? 'bg-emerald-500 hover:bg-emerald-400 text-slate-950'
                    : 'bg-rose-500 hover:bg-rose-400 text-white'
                }`}
              >
                {!currentUid
                  ? `Connect to ${side === 'buy' ? 'Buy' : 'Sell'}`
                  : submitting
                    ? 'Submitting...'
                    : `${side === 'buy' ? 'Buy' : 'Sell'} ${selectedToken.symbol}`}
              </button>
            </form>
          </div>
        </div>

        {/* PANE 2 (Center-Left): Order Book */}
        <div className="lg:col-span-4">
          <OrderBookPanel
            token={selectedToken}
            orders={tokenOrders}
            currentUid={currentUid}
            onSelectOrderToFill={onSelectOrderToFill}
            onCancelOrder={onCancelOrder}
            onOpenPriceDesk={() => onNavigate('price-desk')}
          />
        </div>

        {/* PANE 3 (Center-Right): Price/Depth Chart + Trades & My Transactions */}
        <div className="lg:col-span-5 space-y-3">
          <DepthAndPriceChart
            token={selectedToken}
            orders={tokenOrders}
            trades={tokenTrades}
            svgRef={chartSvgRef}
            onOpenChartGpt={() => setGptOpen(true)}
          />

          {/* Classic ForkDelta Bottom-Right Tabbed Panel: Trades | My Orders | My Trades */}
          <div className="bg-[#141923] border border-slate-800 rounded overflow-hidden">
            <div className="px-3 border-b border-slate-800 bg-[#181F2B] flex items-center justify-between">
              <div className="flex items-center gap-4">
                <button
                  type="button"
                  onClick={() => setLedgerTab('trades')}
                  className={`py-2 text-xs font-medium border-b-2 transition-colors cursor-pointer ${
                    ledgerTab === 'trades'
                      ? 'border-emerald-400 text-white'
                      : 'border-transparent text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Trades
                </button>
                <button
                  type="button"
                  onClick={() => setLedgerTab('my-orders')}
                  className={`py-2 text-xs font-medium border-b-2 transition-colors cursor-pointer ${
                    ledgerTab === 'my-orders'
                      ? 'border-emerald-400 text-white'
                      : 'border-transparent text-slate-400 hover:text-slate-200'
                  }`}
                >
                  My Orders ({myOpenOrders.length})
                </button>
                <button
                  type="button"
                  onClick={() => setLedgerTab('my-trades')}
                  className={`py-2 text-xs font-medium border-b-2 transition-colors cursor-pointer ${
                    ledgerTab === 'my-trades'
                      ? 'border-emerald-400 text-white'
                      : 'border-transparent text-slate-400 hover:text-slate-200'
                  }`}
                >
                  My Trades ({myTrades.length})
                </button>
              </div>
              <span className="text-[11px] font-mono text-slate-400">
                {selectedToken.symbol}/HBAR
              </span>
            </div>

            {ledgerTab === 'trades' && (
              <div className="max-h-[290px] overflow-y-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-800 bg-[#111620] text-[11px] text-slate-400">
                      <th className="py-1.5 px-3 font-medium">Type</th>
                      <th className="py-1.5 px-2 font-medium text-right">{selectedToken.symbol}</th>
                      <th className="py-1.5 px-2 font-medium text-right">HBAR</th>
                      <th className="py-1.5 px-3 font-medium text-right">Price</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/40 text-xs font-mono">
                    {tokenTrades.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="py-8 text-center font-sans text-slate-500">
                          No trades recorded yet.
                        </td>
                      </tr>
                    ) : (
                      tokenTrades.slice(0, 25).map((tr) => (
                        <tr key={tr.id} className="hover:bg-slate-800/30">
                          <td className={`py-1.5 px-3 font-medium ${tr.side === 'buy' ? 'text-emerald-400' : 'text-rose-400'}`}>
                            {tr.side === 'buy' ? 'Buy' : 'Sell'}
                          </td>
                          <td className="py-1.5 px-2 text-right text-slate-200">
                            {formatNumber(tr.amount, 2)}
                          </td>
                          <td className="py-1.5 px-2 text-right text-slate-300">
                            {formatNumber(tr.totalHbar, 2)}
                          </td>
                          <td className="py-1.5 px-3 text-right text-slate-200">
                            {formatNumber(tr.priceHbar, 6)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            )}

            {ledgerTab === 'my-orders' && (
              <div className="max-h-[290px] overflow-y-auto divide-y divide-slate-800/50">
                {myOpenOrders.length === 0 ? (
                  <div className="py-8 text-center text-xs text-slate-500">
                    {currentUid ? 'No open limit orders.' : 'Connect your account to view your open orders.'}
                  </div>
                ) : (
                  myOpenOrders.map((ord) => (
                    <div key={ord.id} className="px-3 py-2 flex items-center justify-between text-xs font-mono">
                      <div>
                        <span className={ord.side === 'buy' ? 'text-emerald-400' : 'text-rose-400'}>
                          {ord.side.toUpperCase()}
                        </span>{' '}
                        <span className="text-white">{ord.tokenSymbol}</span>{' '}
                        <span className="text-slate-400">@ {formatNumber(ord.priceHbar, 6)}</span>
                        <div className="text-[11px] text-slate-500">
                          Remaining: {formatNumber(ord.remainingAmount, 4)} / {formatNumber(ord.amount, 4)}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void onCancelOrder(ord)}
                        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] text-slate-300 hover:text-rose-400 bg-[#0E131B] border border-slate-800 rounded cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                        Cancel
                      </button>
                    </div>
                  ))
                )}
              </div>
            )}

            {ledgerTab === 'my-trades' && (
              <div className="max-h-[290px] overflow-y-auto divide-y divide-slate-800/50">
                {myTrades.length === 0 ? (
                  <div className="py-8 text-center text-xs text-slate-500">
                    {currentUid ? 'No executed trades yet.' : 'Connect your account to view your trade history.'}
                  </div>
                ) : (
                  myTrades.map((tr) => (
                    <div key={tr.id} className="px-3 py-2 flex items-center justify-between text-xs font-mono">
                      <div>
                        <span className={tr.side === 'buy' ? 'text-emerald-400' : 'text-rose-400'}>
                          {tr.side.toUpperCase()}
                        </span>{' '}
                        <span className="text-white">{formatNumber(tr.amount, 3)} {tr.tokenSymbol}</span>
                      </div>
                      <div className="text-slate-300">
                        {formatNumber(tr.totalHbar, 3)} HBAR @ {formatNumber(tr.priceHbar, 6)}
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      <TradingGptDrawer
        isOpen={gptOpen}
        onClose={() => setGptOpen(false)}
        token={selectedToken}
        orders={orders}
        trades={trades}
        wallet={wallet}
        currentUid={currentUid}
        premiumPass={premiumPass}
        onUnlockPremiumViaEscrow={onUnlockPremiumViaEscrow}
        onOpenConnect={onOpenConnect}
        captureChartPng={captureChartPng}
      />

      <AutoTradeDrawer
        isOpen={autoTradeOpen}
        onClose={() => setAutoTradeOpen(false)}
        token={selectedToken}
        orders={orders}
        trades={trades}
        wallet={wallet}
        currentUid={currentUid}
        strategy={activeTokenStrategy}
        onOpenConnect={onOpenConnect}
        captureChartPng={captureChartPng}
        onSaveStrategy={onSaveAutoStrategy}
        onExecuteCycle={onExecuteAutoCycle}
        onOpenContracts={() => {
          setAutoTradeOpen(false);
          onNavigate('contracts');
        }}
      />
    </div>
  );
}
