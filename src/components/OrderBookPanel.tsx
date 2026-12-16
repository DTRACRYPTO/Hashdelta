import { ArrowUpRight, X } from 'lucide-react';
import { formatNumber, type HederaToken, type LimitOrder } from '../types/dex';

interface OrderBookPanelProps {
  token: HederaToken;
  orders: LimitOrder[];
  currentUid: string | null;
  onSelectOrderToFill: (order: LimitOrder) => void;
  onCancelOrder: (order: LimitOrder) => Promise<void>;
  onOpenPriceDesk: () => void;
}

export function OrderBookPanel({
  token,
  orders,
  currentUid,
  onSelectOrderToFill,
  onCancelOrder,
  onOpenPriceDesk,
}: OrderBookPanelProps) {
  const openOrders = orders.filter(
    (o) => o.status === 'open' || o.status === 'partial'
  );

  // ForkDelta / EtherDelta order: Asks sorted descending so lowest ask sits directly above spread
  const asks = openOrders
    .filter((o) => o.side === 'sell')
    .sort((a, b) => b.priceHbar - a.priceHbar);

  // Bids sorted descending so highest bid sits directly below spread
  const bids = openOrders
    .filter((o) => o.side === 'buy')
    .sort((a, b) => b.priceHbar - a.priceHbar);

  const lowestAsk = asks.length > 0 ? asks[asks.length - 1].priceHbar : null;
  const highestBid = bids.length > 0 ? bids[0].priceHbar : null;
  const spreadAbs =
    lowestAsk !== null && highestBid !== null ? lowestAsk - highestBid : null;
  const spreadPct =
    spreadAbs !== null && lowestAsk ? (spreadAbs / lowestAsk) * 100 : null;

  const maxDepth = Math.max(...openOrders.map((o) => o.remainingAmount), 1);

  return (
    <div className="bg-[#141923] border border-slate-800 rounded flex flex-col h-full min-h-[580px]">
      <div className="px-3 py-2 border-b border-slate-800 flex items-center justify-between gap-2 bg-[#181F2B]">
        <h2 className="text-xs font-display font-semibold text-slate-100">
          Order Book
        </h2>
        <span className="text-[11px] text-slate-400">
          Click order to fill
        </span>
      </div>

      {/* Classic ForkDelta 3-column Header */}
      <div className="grid grid-cols-12 px-3 py-1.5 text-[11px] font-medium text-slate-400 border-b border-slate-800/80 bg-[#111620]">
        <div className="col-span-4">Price ({token.symbol}/HBAR)</div>
        <div className="col-span-4 text-right">{token.symbol}</div>
        <div className="col-span-4 text-right">HBAR</div>
      </div>

      {/* Asks (Sell Orders) */}
      <div className="flex-1 overflow-y-auto divide-y divide-slate-800/35 max-h-[245px] flex flex-col justify-end">
        {asks.length === 0 ? (
          <div className="py-6 text-center text-xs text-slate-500">
            No open sell orders
          </div>
        ) : (
          asks.map((order) => {
            const fillRatio = Math.min(100, (order.remainingAmount / maxDepth) * 100);
            const isMine = Boolean(currentUid && currentUid === order.makerUid);
            const hbarVal = order.remainingAmount * order.priceHbar;
            return (
              <div
                key={order.id}
                onClick={() => onSelectOrderToFill(order)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectOrderToFill(order);
                  }
                }}
                className="relative grid grid-cols-12 items-center px-3 py-1.5 text-xs font-mono hover:bg-rose-500/15 cursor-pointer transition-colors"
              >
                <div
                  className="absolute inset-y-0 right-0 bg-rose-500/10 pointer-events-none"
                  style={{ width: `${fillRatio}%` }}
                />
                <div className="relative col-span-4 text-rose-400 font-medium">
                  {formatNumber(order.priceHbar, 6)}
                </div>
                <div className="relative col-span-4 text-right text-slate-200">
                  {formatNumber(order.remainingAmount, 2)}
                </div>
                <div className="relative col-span-4 text-right flex items-center justify-end gap-1.5 text-slate-300">
                  <span>{formatNumber(hbarVal, 2)}</span>
                  {isMine && (
                    <button
                      type="button"
                      title="Cancel your order"
                      onClick={(e) => {
                        e.stopPropagation();
                        void onCancelOrder(order);
                      }}
                      className="p-0.5 text-slate-400 hover:text-rose-400 rounded cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Mid-Market Spread / Anchor Strip */}
      <div className="px-3 py-2 bg-[#0E131B] border-y border-slate-800 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-mono">
          <span className="text-white font-semibold">
            {formatNumber(token.referencePriceHbar, 6)}
          </span>
          <span className="text-slate-500">·</span>
          <span className="text-slate-400">
            {spreadPct !== null ? `Spread ${spreadPct.toFixed(2)}%` : 'Mid Anchor'}
          </span>
        </div>
        <button
          type="button"
          onClick={onOpenPriceDesk}
          className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-400 hover:text-emerald-300 whitespace-nowrap cursor-pointer"
        >
          Price Desk
          <ArrowUpRight className="w-3 h-3" />
        </button>
      </div>

      {/* Bids (Buy Orders) */}
      <div className="flex-1 overflow-y-auto divide-y divide-slate-800/35 max-h-[245px]">
        {bids.length === 0 ? (
          <div className="py-6 text-center text-xs text-slate-500">
            No open buy orders
          </div>
        ) : (
          bids.map((order) => {
            const fillRatio = Math.min(100, (order.remainingAmount / maxDepth) * 100);
            const isMine = Boolean(currentUid && currentUid === order.makerUid);
            const hbarVal = order.remainingAmount * order.priceHbar;
            return (
              <div
                key={order.id}
                onClick={() => onSelectOrderToFill(order)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectOrderToFill(order);
                  }
                }}
                className="relative grid grid-cols-12 items-center px-3 py-1.5 text-xs font-mono hover:bg-emerald-500/15 cursor-pointer transition-colors"
              >
                <div
                  className="absolute inset-y-0 right-0 bg-emerald-500/10 pointer-events-none"
                  style={{ width: `${fillRatio}%` }}
                />
                <div className="relative col-span-4 text-emerald-400 font-medium">
                  {formatNumber(order.priceHbar, 6)}
                </div>
                <div className="relative col-span-4 text-right text-slate-200">
                  {formatNumber(order.remainingAmount, 2)}
                </div>
                <div className="relative col-span-4 text-right flex items-center justify-end gap-1.5 text-slate-300">
                  <span>{formatNumber(hbarVal, 2)}</span>
                  {isMine && (
                    <button
                      type="button"
                      title="Cancel your order"
                      onClick={(e) => {
                        e.stopPropagation();
                        void onCancelOrder(order);
                      }}
                      className="p-0.5 text-slate-400 hover:text-rose-400 rounded cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
