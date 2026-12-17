import { Bot } from 'lucide-react';
import { useMemo, useState, type RefObject } from 'react';
import {
  formatNumber,
  type ExecutedTrade,
  type HederaToken,
  type LimitOrder,
} from '../types/dex';

interface DepthAndPriceChartProps {
  token: HederaToken;
  orders: LimitOrder[];
  trades: ExecutedTrade[];
  svgRef?: RefObject<SVGSVGElement | null>;
  onOpenChartGpt?: () => void;
}

export function DepthAndPriceChart({
  token,
  orders,
  trades,
  svgRef,
  onOpenChartGpt,
}: DepthAndPriceChartProps) {
  const [chartMode, setChartMode] = useState<'depth' | 'price'>('depth');
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const activeBids = useMemo(
    () =>
      orders
        .filter((o) => o.side === 'buy' && (o.status === 'open' || o.status === 'partial'))
        .sort((a, b) => b.priceHbar - a.priceHbar),
    [orders]
  );

  const activeAsks = useMemo(
    () =>
      orders
        .filter((o) => o.side === 'sell' && (o.status === 'open' || o.status === 'partial'))
        .sort((a, b) => a.priceHbar - b.priceHbar),
    [orders]
  );

  const depthData = useMemo(() => {
    const bidPoints: Array<{ price: number; cumQty: number; side: 'bid' }> = [];
    let cumBid = 0;
    for (const o of activeBids) {
      cumBid += o.remainingAmount;
      bidPoints.push({ price: o.priceHbar, cumQty: cumBid, side: 'bid' });
    }
    bidPoints.reverse(); // ascending price left -> mid

    const askPoints: Array<{ price: number; cumQty: number; side: 'ask' }> = [];
    let cumAsk = 0;
    for (const o of activeAsks) {
      cumAsk += o.remainingAmount;
      askPoints.push({ price: o.priceHbar, cumQty: cumAsk, side: 'ask' });
    }

    return { bidPoints, askPoints };
  }, [activeBids, activeAsks]);

  const sortedTrades = useMemo(
    () =>
      [...trades].sort((a, b) => {
        const ta = a.createdAt?.toMillis() ?? 0;
        const tb = b.createdAt?.toMillis() ?? 0;
        return ta - tb;
      }),
    [trades]
  );

  const width = 640;
  const height = 220;
  const padX = 16;
  const padY = 18;

  const renderDepthChart = () => {
    const { bidPoints, askPoints } = depthData;
    const all = [...bidPoints, ...askPoints];
    if (all.length === 0) {
      return (
        <div className="h-[220px] flex flex-col items-center justify-center text-center px-6">
          <p className="text-sm text-slate-300">No active order book depth yet for {token.symbol}</p>
          <p className="text-xs text-slate-500 mt-1">
            Place a limit order on the left or publish a quote ladder from the Price Desk.
          </p>
        </div>
      );
    }

    const prices = all.map((p) => p.price);
    const minP = Math.min(...prices, token.referencePriceHbar * 0.9);
    const maxP = Math.max(...prices, token.referencePriceHbar * 1.1);
    const pSpan = Math.max(maxP - minP, 0.000001);
    const maxCum = Math.max(...all.map((p) => p.cumQty), 1);

    const toX = (p: number) => padX + ((p - minP) / pSpan) * (width - padX * 2);
    const toY = (q: number) => height - padY - (q / maxCum) * (height - padY * 2);

    const bidPath =
      bidPoints.length > 0
        ? bidPoints
            .map((pt, idx) => `${idx === 0 ? 'M' : 'L'} ${toX(pt.price).toFixed(1)} ${toY(pt.cumQty).toFixed(1)}`)
            .join(' ')
        : '';

    const bidArea =
      bidPoints.length > 0
        ? `${bidPath} L ${toX(bidPoints[bidPoints.length - 1].price).toFixed(1)} ${(height - padY).toFixed(1)} L ${toX(bidPoints[0].price).toFixed(1)} ${(height - padY).toFixed(1)} Z`
        : '';

    const askPath =
      askPoints.length > 0
        ? askPoints
            .map((pt, idx) => `${idx === 0 ? 'M' : 'L'} ${toX(pt.price).toFixed(1)} ${toY(pt.cumQty).toFixed(1)}`)
            .join(' ')
        : '';

    const askArea =
      askPoints.length > 0
        ? `${askPath} L ${toX(askPoints[askPoints.length - 1].price).toFixed(1)} ${(height - padY).toFixed(1)} L ${toX(askPoints[0].price).toFixed(1)} ${(height - padY).toFixed(1)} Z`
        : '';

    const refX = toX(token.referencePriceHbar);

    return (
      <svg ref={svgRef} viewBox={`0 0 ${width} ${height}`} className="w-full h-[220px] select-none">
        {/* Horizontal Grid */}
        {[0.25, 0.5, 0.75].map((ratio) => {
          const y = padY + ratio * (height - padY * 2);
          return (
            <line
              key={ratio}
              x1={padX}
              x2={width - padX}
              y1={y}
              y2={y}
              stroke="#1e293b"
              strokeDasharray="3 3"
            />
          );
        })}

        {/* Reference Price Vertical Anchor */}
        <line
          x1={refX}
          x2={refX}
          y1={padY}
          y2={height - padY}
          stroke="#475569"
          strokeDasharray="4 4"
        />
        <text
          x={Math.min(Math.max(refX, 60), width - 70)}
          y={13}
          textAnchor="middle"
          className="fill-slate-400 text-[10px] font-mono"
        >
          Ref {formatNumber(token.referencePriceHbar, 4)} HBAR
        </text>

        {bidArea && <path d={bidArea} fill="rgba(16, 185, 129, 0.16)" />}
        {bidPath && <path d={bidPath} fill="none" stroke="#10b981" strokeWidth="2" />}

        {askArea && <path d={askArea} fill="rgba(244, 63, 94, 0.16)" />}
        {askPath && <path d={askPath} fill="none" stroke="#f43f5e" strokeWidth="2" />}

        {all.map((pt, i) => (
          <circle
            key={`${pt.side}-${i}`}
            cx={toX(pt.price)}
            cy={toY(pt.cumQty)}
            r={hoverIdx === i ? 5 : 3}
            className={`${pt.side === 'bid' ? 'fill-emerald-400' : 'fill-rose-400'} cursor-pointer`}
            onMouseEnter={() => setHoverIdx(i)}
            onMouseLeave={() => setHoverIdx(null)}
          />
        ))}

        {hoverIdx !== null && all[hoverIdx] && (
          <g>
            <rect
              x={Math.min(Math.max(toX(all[hoverIdx].price) - 68, 8), width - 144)}
              y={22}
              width={136}
              height={36}
              rx={4}
              fill="#0b0f17"
              stroke="#334155"
            />
            <text
              x={Math.min(Math.max(toX(all[hoverIdx].price), 76), width - 76)}
              y={37}
              textAnchor="middle"
              className="fill-slate-100 text-[10px] font-mono"
            >
              {formatNumber(all[hoverIdx].price, 5)} HBAR
            </text>
            <text
              x={Math.min(Math.max(toX(all[hoverIdx].price), 76), width - 76)}
              y={50}
              textAnchor="middle"
              className="fill-slate-400 text-[10px] font-mono"
            >
              Depth: {formatNumber(all[hoverIdx].cumQty, 2)} {token.symbol}
            </text>
          </g>
        )}
      </svg>
    );
  };

  const renderPriceHistory = () => {
    if (sortedTrades.length === 0) {
      return (
        <div className="h-[220px] flex flex-col items-center justify-center text-center px-6">
          <p className="text-sm text-slate-300">No executed trades yet for {token.symbol}</p>
          <p className="text-xs text-slate-500 mt-1">
            Anchor price is currently {formatNumber(token.referencePriceHbar, 5)} HBAR. Click any order to execute the first peer-to-peer trade.
          </p>
        </div>
      );
    }

    const points = sortedTrades.map((t) => t.priceHbar);
    const minP = Math.min(...points, token.referencePriceHbar) * 0.96;
    const maxP = Math.max(...points, token.referencePriceHbar) * 1.04;
    const pSpan = Math.max(maxP - minP, 0.000001);

    const toX = (idx: number) =>
      sortedTrades.length === 1
        ? width / 2
        : padX + (idx / (sortedTrades.length - 1)) * (width - padX * 2);
    const toY = (p: number) => height - padY - ((p - minP) / pSpan) * (height - padY * 2);

    const pathD = sortedTrades
      .map((t, idx) => `${idx === 0 ? 'M' : 'L'} ${toX(idx).toFixed(1)} ${toY(t.priceHbar).toFixed(1)}`)
      .join(' ');
    const refY = toY(token.referencePriceHbar);

    return (
      <svg ref={svgRef} viewBox={`0 0 ${width} ${height}`} className="w-full h-[220px] select-none">
        <line
          x1={padX}
          x2={width - padX}
          y1={refY}
          y2={refY}
          stroke="#475569"
          strokeDasharray="4 4"
        />
        <text x={width - padX} y={refY - 5} textAnchor="end" className="fill-slate-400 text-[10px] font-mono">
          Ref {formatNumber(token.referencePriceHbar, 4)}
        </text>
        {sortedTrades.length > 1 && (
          <path d={pathD} fill="none" stroke="#10b981" strokeWidth="2" />
        )}
        {sortedTrades.map((t, i) => (
          <circle
            key={t.id}
            cx={toX(i)}
            cy={toY(t.priceHbar)}
            r={4}
            className={t.side === 'buy' ? 'fill-emerald-400' : 'fill-rose-400'}
          />
        ))}
      </svg>
    );
  };

  return (
    <div className="bg-[#111722] border border-slate-800 rounded-lg overflow-hidden">
      <div className="px-4 py-2.5 border-b border-slate-800 flex items-center justify-between gap-4">
        <div className="flex items-center gap-1 bg-[#0B0F17] p-0.5 rounded-md border border-slate-800">
          <button
            type="button"
            onClick={() => setChartMode('depth')}
            className={`px-3 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
              chartMode === 'depth'
                ? 'bg-[#1A2333] text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Order Book Depth
          </button>
          <button
            type="button"
            onClick={() => setChartMode('price')}
            className={`px-3 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
              chartMode === 'price'
                ? 'bg-[#1A2333] text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Price History
          </button>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <div className="hidden sm:block text-xs font-mono text-slate-400 whitespace-nowrap">
            {activeBids.length} Bids · {activeAsks.length} Asks · {trades.length} Trades
          </div>
          {onOpenChartGpt && (
            <button
              type="button"
              onClick={onOpenChartGpt}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-emerald-300 bg-[#0B0F17] hover:bg-slate-800 border border-slate-700 rounded whitespace-nowrap cursor-pointer"
            >
              <Bot className="w-3.5 h-3.5" />
              <span>Analyze Chart</span>
            </button>
          )}
        </div>
      </div>
      <div className="p-2">{chartMode === 'depth' ? renderDepthChart() : renderPriceHistory()}</div>
    </div>
  );
}
