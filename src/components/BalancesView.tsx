import { RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { fetchHederaAccountSnapshot, type MirrorAccountInfo } from '../lib/hederaMirror';
import {
  formatNumber,
  HEDERA_ID_PATTERN,
  type DexWallet,
  type ExecutedTrade,
  type HederaNetwork,
  type HederaToken,
  type LimitOrder,
} from '../types/dex';

interface BalancesViewProps {
  tokens: HederaToken[];
  wallet: DexWallet | null;
  orders: LimitOrder[];
  trades: ExecutedTrade[];
  currentUid: string | null;
  onSignIn: () => Promise<void>;
  onUpdateWallet: (params: {
    hederaAccountId: string;
    hbarDelta?: number;
    tokenDocId?: string;
    tokenDelta?: number;
  }) => Promise<void>;
  onClaimMakerTrades: () => Promise<number>;
}

export function BalancesView({
  tokens,
  wallet,
  orders,
  trades,
  currentUid,
  onSignIn,
  onUpdateWallet,
  onClaimMakerTrades,
}: BalancesViewProps) {
  const [accountId, setAccountId] = useState(wallet?.hederaAccountId || '');
  const [network, setNetwork] = useState<HederaNetwork>('mainnet');
  const [mirrorInfo, setMirrorInfo] = useState<MirrorAccountInfo | null>(null);
  const [mirrorLoading, setMirrorLoading] = useState(false);

  const [hbarInput, setHbarInput] = useState('500');
  const [selectedTokenDocId, setSelectedTokenDocId] = useState(tokens[0]?.id || '');
  const [tokenAmountInput, setTokenAmountInput] = useState('1000');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    if (wallet?.hederaAccountId) {
      setAccountId(wallet.hederaAccountId);
    }
  }, [wallet?.hederaAccountId]);

  useEffect(() => {
    if (!selectedTokenDocId && tokens.length > 0) {
      setSelectedTokenDocId(tokens[0].id);
    }
  }, [tokens, selectedTokenDocId]);

  const unclaimedCount = currentUid
    ? trades.filter((t) => t.makerUid === currentUid && !t.makerClaimed).length
    : 0;

  const lockedHbar = currentUid
    ? orders
        .filter(
          (o) =>
            o.makerUid === currentUid &&
            o.side === 'buy' &&
            (o.status === 'open' || o.status === 'partial')
        )
        .reduce((sum, o) => sum + o.remainingAmount * o.priceHbar, 0)
    : 0;

  const handleCheckMirror = async () => {
    if (!HEDERA_ID_PATTERN.test(accountId.trim())) {
      setFeedback({ type: 'err', text: 'Enter a valid Hedera Account ID (e.g. 0.0.123456).' });
      return;
    }
    setMirrorLoading(true);
    setFeedback(null);
    try {
      const info = await fetchHederaAccountSnapshot(accountId, network);
      setMirrorInfo(info);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to query Hedera Mirror Node.',
      });
    } finally {
      setMirrorLoading(false);
    }
  };

  const handleSaveAccountId = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    try {
      await onUpdateWallet({ hederaAccountId: accountId });
      setFeedback({ type: 'ok', text: `Linked Hedera Account ${accountId.trim()}.` });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to update account ID.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleHbarMove = async (direction: 1 | -1) => {
    const val = Number(hbarInput);
    if (!(val > 0)) {
      setFeedback({ type: 'err', text: 'Enter a positive HBAR amount.' });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      await onUpdateWallet({
        hederaAccountId: accountId || wallet?.hederaAccountId || '0.0.100001',
        hbarDelta: direction * val,
      });
      setFeedback({
        type: 'ok',
        text: `${direction > 0 ? 'Deposited' : 'Withdrew'} ${formatNumber(val, 4)} HBAR.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'HBAR transfer failed.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleTokenMove = async (direction: 1 | -1) => {
    const val = Number(tokenAmountInput);
    const tok = tokens.find((t) => t.id === selectedTokenDocId);
    if (!tok || !(val > 0)) {
      setFeedback({ type: 'err', text: 'Select a token and enter a positive quantity.' });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      await onUpdateWallet({
        hederaAccountId: accountId || wallet?.hederaAccountId || '0.0.100001',
        tokenDocId: tok.id,
        tokenDelta: direction * val,
      });
      setFeedback({
        type: 'ok',
        text: `${direction > 0 ? 'Deposited' : 'Withdrew'} ${formatNumber(val, 4)} ${tok.symbol}.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Token escrow transfer failed.',
      });
    } finally {
      setBusy(false);
    }
  };

  if (!currentUid) {
    return (
      <div className="max-w-xl mx-auto px-4 py-14 text-center space-y-4">
        <h1 className="text-2xl font-display font-semibold text-white">
          Hedera Account & DEX Escrow
        </h1>
        <p className="text-sm text-slate-400">
          Connect your account to link a Hedera Account ID (0.0.x), manage HBAR and HTS token escrow balances, and settle peer-to-peer fills.
        </p>
        <button
          type="button"
          onClick={() => void onSignIn()}
          className="px-5 py-2.5 text-sm font-semibold bg-emerald-400 hover:bg-emerald-300 text-slate-950 rounded-md cursor-pointer"
        >
          Connect Account
        </button>
      </div>
    );
  }

  return (
    <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-6 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-5">
        <div>
          <h1 className="text-2xl font-display font-semibold text-white">
            Hedera Account & Escrow Balances
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            Manage your linked Hedera Account ID, inspect live Mirror Node balances, and deposit or withdraw HBAR and self-listed HTS tokens.
          </p>
        </div>

        {unclaimedCount > 0 && (
          <button
            type="button"
            onClick={() => void onClaimMakerTrades()}
            className="px-4 py-2 text-xs font-semibold bg-emerald-400 hover:bg-emerald-300 text-slate-950 rounded-md cursor-pointer"
          >
            Claim {unclaimedCount} Maker Fill{unclaimedCount > 1 ? 's' : ''}
          </button>
        )}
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

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Hedera Account Link & Deposits */}
        <div className="lg:col-span-5 space-y-5">
          <form
            onSubmit={(e) => void handleSaveAccountId(e)}
            className="bg-[#111722] border border-slate-800 rounded-lg p-5 space-y-4"
          >
            <h2 className="text-sm font-display font-semibold text-white">
              Linked Hedera Account ID
            </h2>
            <div className="grid grid-cols-3 gap-3">
              <input
                type="text"
                value={accountId}
                onChange={(e) => setAccountId(e.target.value)}
                placeholder="0.0.123456"
                className="col-span-2 px-3 py-2 bg-[#0B0F17] border border-slate-700 rounded-md text-sm font-mono text-white focus:outline-none"
              />
              <select
                value={network}
                onChange={(e) => setNetwork(e.target.value as HederaNetwork)}
                className="px-2.5 py-2 bg-[#0B0F17] border border-slate-700 rounded-md text-sm text-white focus:outline-none"
              >
                <option value="mainnet">Mainnet</option>
                <option value="testnet">Testnet</option>
              </select>
            </div>
            <div className="flex items-center gap-3">
              <button
                type="submit"
                disabled={busy}
                className="flex-1 py-2 text-xs font-semibold bg-emerald-400 hover:bg-emerald-300 text-slate-950 rounded-md cursor-pointer"
              >
                Save Account ID
              </button>
              <button
                type="button"
                disabled={mirrorLoading}
                onClick={() => void handleCheckMirror()}
                className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 text-xs font-medium text-slate-200 bg-[#0B0F17] hover:bg-slate-800 border border-slate-700 rounded-md cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${mirrorLoading ? 'animate-spin' : ''}`} />
                Query Mirror Node
              </button>
            </div>
            {mirrorInfo && (
              <div className="p-3 bg-[#0B0F17] border border-slate-800 rounded-md text-xs font-mono space-y-1">
                <div className="text-slate-300">
                  On-Chain HBAR: <span className="text-emerald-400">{formatNumber(mirrorInfo.hbarBalance, 4)} HBAR</span>
                </div>
                <div className="text-slate-400">
                  Associated HTS Tokens: {mirrorInfo.tokens.length}
                </div>
              </div>
            )}
          </form>

          {/* HBAR & Token Escrow Deposit/Withdraw */}
          <div className="bg-[#111722] border border-slate-800 rounded-lg p-5 space-y-5">
            <h2 className="text-sm font-display font-semibold text-white">
              Deposit & Withdraw DEX Escrow
            </h2>

            <div className="space-y-2">
              <div className="flex justify-between text-xs">
                <span className="text-slate-300">HBAR Amount</span>
                <span className="font-mono text-slate-400">
                  Escrow: {formatNumber(wallet?.hbarBalance ?? 0, 4)} HBAR
                </span>
              </div>
              <div className="flex gap-2">
                <input
                  type="number"
                  step="any"
                  min="0.001"
                  value={hbarInput}
                  onChange={(e) => setHbarInput(e.target.value)}
                  className="flex-1 px-3 py-2 bg-[#0B0F17] border border-slate-700 rounded-md text-sm font-mono text-white focus:outline-none"
                />
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleHbarMove(1)}
                  className="px-3.5 py-2 text-xs font-semibold bg-emerald-500 hover:bg-emerald-400 text-slate-950 rounded-md cursor-pointer"
                >
                  Deposit
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleHbarMove(-1)}
                  className="px-3.5 py-2 text-xs font-medium text-slate-200 bg-[#0B0F17] hover:bg-slate-800 border border-slate-700 rounded-md cursor-pointer"
                >
                  Withdraw
                </button>
              </div>
            </div>

            {tokens.length > 0 && (
              <div className="space-y-2 pt-3 border-t border-slate-800">
                <label htmlFor="escrow-token-select" className="block text-xs text-slate-300">
                  Self-Listed HTS Token
                </label>
                <select
                  id="escrow-token-select"
                  value={selectedTokenDocId}
                  onChange={(e) => setSelectedTokenDocId(e.target.value)}
                  className="w-full px-3 py-2 bg-[#0B0F17] border border-slate-700 rounded-md text-xs font-mono text-white focus:outline-none"
                >
                  {tokens.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.symbol} ({t.hederaTokenId}) — Escrow:{' '}
                      {formatNumber(wallet?.tokenBalances?.[t.id] ?? 0, 4)}
                    </option>
                  ))}
                </select>
                <div className="flex gap-2">
                  <input
                    type="number"
                    step="any"
                    min="0.001"
                    value={tokenAmountInput}
                    onChange={(e) => setTokenAmountInput(e.target.value)}
                    className="flex-1 px-3 py-2 bg-[#0B0F17] border border-slate-700 rounded-md text-sm font-mono text-white focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleTokenMove(1)}
                    className="px-3.5 py-2 text-xs font-semibold bg-emerald-500 hover:bg-emerald-400 text-slate-950 rounded-md cursor-pointer"
                  >
                    Deposit
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleTokenMove(-1)}
                    className="px-3.5 py-2 text-xs font-medium text-slate-200 bg-[#0B0F17] hover:bg-slate-800 border border-slate-700 rounded-md cursor-pointer"
                  >
                    Withdraw
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Right: Portfolio Table */}
        <div className="lg:col-span-7 bg-[#111722] border border-slate-800 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between">
            <h2 className="text-sm font-display font-semibold text-white">
              Escrow & Locked Order Balances
            </h2>
            <span className="text-xs font-mono text-slate-400">
              Locked in Buy Orders: {formatNumber(lockedHbar, 4)} HBAR
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-800 text-[11px] text-slate-400">
                  <th className="py-2.5 px-4 font-medium">Asset</th>
                  <th className="py-2.5 px-3 font-medium">Hedera ID</th>
                  <th className="py-2.5 px-3 font-medium text-right">Available Escrow</th>
                  <th className="py-2.5 px-4 font-medium text-right">In Open Asks</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60 text-xs font-mono">
                <tr>
                  <td className="py-3 px-4 font-sans font-semibold text-white">HBAR</td>
                  <td className="py-3 px-3 text-slate-400">Native</td>
                  <td className="py-3 px-3 text-right text-emerald-400">
                    {formatNumber(wallet?.hbarBalance ?? 0, 4)}
                  </td>
                  <td className="py-3 px-4 text-right text-slate-300">
                    {formatNumber(lockedHbar, 4)} HBAR
                  </td>
                </tr>
                {tokens.map((t) => {
                  const avail = wallet?.tokenBalances?.[t.id] ?? 0;
                  const lockedTok = orders
                    .filter(
                      (o) =>
                        o.makerUid === currentUid &&
                        o.tokenDocId === t.id &&
                        o.side === 'sell' &&
                        (o.status === 'open' || o.status === 'partial')
                    )
                    .reduce((sum, o) => sum + o.remainingAmount, 0);
                  return (
                    <tr key={t.id} className="hover:bg-slate-800/30">
                      <td className="py-3 px-4 font-sans">
                        <span className="font-semibold text-white">{t.symbol}</span>
                        <span className="text-slate-400 ml-1.5">{t.name}</span>
                      </td>
                      <td className="py-3 px-3 text-slate-400">{t.hederaTokenId}</td>
                      <td className="py-3 px-3 text-right text-slate-200">
                        {formatNumber(avail, 4)}
                      </td>
                      <td className="py-3 px-4 text-right text-slate-400">
                        {formatNumber(lockedTok, 4)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
