import { X } from 'lucide-react';
import { useState } from 'react';
import {
  formatNumber,
  roundNum,
  type DexWallet,
  type LimitOrder,
} from '../types/dex';

interface FillOrderModalProps {
  order: LimitOrder;
  wallet: DexWallet | null;
  isSignedIn: boolean;
  onOpenConnect: () => void;
  onConfirmFill: (order: LimitOrder, fillAmount: number) => Promise<void>;
  onSeedLiveMarkets?: () => Promise<void>;
  onClose: () => void;
}

export function FillOrderModal({
  order,
  wallet,
  isSignedIn,
  onOpenConnect,
  onConfirmFill,
  onSeedLiveMarkets,
  onClose,
}: FillOrderModalProps) {
  const [fillAmountStr, setFillAmountStr] = useState(
    String(order.remainingAmount)
  );
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const isPublicPreview = order.id.startsWith('pub_');
  const parsedAmount = Number(fillAmountStr);
  const validAmount =
    Number.isFinite(parsedAmount) &&
    parsedAmount > 0 &&
    parsedAmount <= order.remainingAmount;
  const hbarTotal = validAmount ? roundNum(parsedAmount * order.priceHbar, 6) : 0;

  const takerSide = order.side === 'sell' ? 'Buy' : 'Sell';
  const availableHbar = wallet?.hbarBalance ?? 0;
  const availableToken = wallet?.tokenBalances?.[order.tokenDocId] ?? 0;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validAmount) {
      setErrorMsg(`Enter a quantity between 0 and ${order.remainingAmount}.`);
      return;
    }
    setErrorMsg(null);
    setSubmitting(true);
    try {
      if (isPublicPreview && onSeedLiveMarkets) {
        await onSeedLiveMarkets();
        onClose();
        return;
      }
      await onConfirmFill(order, parsedAmount);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Trade execution failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-[#141923] border border-slate-700 rounded-lg shadow-2xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between bg-[#181F2B]">
          <div>
            <h3 className="text-sm font-display font-semibold text-white">
              {takerSide} Order — {order.tokenSymbol} / HBAR
            </h3>
            <p className="text-xs text-slate-400 mt-0.5 font-mono">
              {order.hederaTokenId} · Maker {order.makerAccountId}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-white rounded-md cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="p-5 space-y-4">
          <div className="grid grid-cols-2 gap-3 text-xs bg-[#0E131B] border border-slate-800 rounded p-3">
            <div>
              <div className="text-slate-400">Action</div>
              <div
                className={`font-mono font-semibold text-sm mt-0.5 ${
                  takerSide === 'Buy' ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {takerSide} {order.tokenSymbol}
              </div>
            </div>
            <div className="text-right">
              <div className="text-slate-400">Price</div>
              <div className="font-mono font-semibold text-sm text-white mt-0.5">
                {formatNumber(order.priceHbar, 6)} HBAR
              </div>
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <label htmlFor="fill-amount" className="text-slate-300 font-medium">
                Amount ({order.tokenSymbol})
              </label>
              <span className="font-mono text-slate-400">
                Available: {formatNumber(order.remainingAmount, 4)}
              </span>
            </div>
            <input
              id="fill-amount"
              type="number"
              step="any"
              min="0.000001"
              max={order.remainingAmount}
              value={fillAmountStr}
              onChange={(e) => setFillAmountStr(e.target.value)}
              className="w-full px-3 py-2 bg-[#0E131B] border border-slate-700 focus:border-emerald-500 rounded text-sm font-mono text-white focus:outline-none"
            />
            <div className="flex items-center gap-2 pt-1">
              {[0.25, 0.5, 0.75, 1].map((pct) => (
                <button
                  key={pct}
                  type="button"
                  onClick={() =>
                    setFillAmountStr(String(roundNum(order.remainingAmount * pct, 6)))
                  }
                  className="flex-1 py-1 text-[11px] font-mono text-slate-300 bg-[#0E131B] hover:bg-slate-800 border border-slate-800 rounded transition-colors cursor-pointer"
                >
                  {pct * 100}%
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5 text-xs bg-[#0E131B] border border-slate-800 rounded p-3 font-mono">
            <div className="flex justify-between">
              <span className="text-slate-400">Total HBAR</span>
              <span className="text-white font-semibold">{formatNumber(hbarTotal, 6)} HBAR</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">Your Escrow</span>
              <span className="text-slate-300">
                {takerSide === 'Buy'
                  ? `${formatNumber(availableHbar, 4)} HBAR`
                  : `${formatNumber(availableToken, 4)} ${order.tokenSymbol}`}
              </span>
            </div>
          </div>

          {isPublicPreview && (
            <div className="p-2.5 text-xs text-amber-200 bg-amber-950/40 border border-amber-900/70 rounded">
              This is a public market preview row. Connect your account and initialize live markets to post or fill real peer-to-peer orders.
            </div>
          )}

          {errorMsg && (
            <div className="p-2.5 text-xs text-rose-300 bg-rose-950/50 border border-rose-900 rounded">
              {errorMsg}
            </div>
          )}

          {!isSignedIn ? (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenConnect();
              }}
              className="w-full py-2.5 text-xs font-semibold bg-emerald-500 hover:bg-emerald-400 text-slate-950 rounded transition-colors cursor-pointer"
            >
              Connect Wallet &amp; Sign In to Trade
            </button>
          ) : (
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={onClose}
                className="flex-1 py-2 text-xs font-medium text-slate-300 bg-[#0E131B] hover:bg-slate-800 border border-slate-700 rounded transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting || !validAmount}
                className={`flex-2 py-2 px-4 text-xs font-semibold rounded transition-colors cursor-pointer disabled:opacity-50 ${
                  takerSide === 'Buy'
                    ? 'bg-emerald-500 hover:bg-emerald-400 text-slate-950'
                    : 'bg-rose-500 hover:bg-rose-400 text-white'
                }`}
              >
                {submitting
                  ? 'Executing...'
                  : isPublicPreview
                    ? 'Initialize Live Markets'
                    : `${takerSide} ${formatNumber(validAmount ? parsedAmount : 0, 4)} ${order.tokenSymbol}`}
              </button>
            </div>
          )}
        </form>
      </div>
    </div>
  );
}
