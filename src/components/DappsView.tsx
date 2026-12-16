import { ArrowUpRight, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  HASHPACK_DAPPS,
  type DappCategory,
  type HashPackDapp,
} from '../data/hederaEcosystem';
import type { HederaToken } from '../types/dex';

interface DappsViewProps {
  tokens: HederaToken[];
  onTradeTokenDoc: (tokenDocId: string) => void;
  onListTokenId: (hederaTokenId: string) => void;
}

const CATEGORIES: DappCategory[] = [
  'All',
  'DeFi & DEX',
  'Staking & Lending',
  'NFTs & Creators',
  'Bridges & Tools',
];

export function DappsView({
  tokens,
  onTradeTokenDoc,
  onListTokenId,
}: DappsViewProps) {
  const [category, setCategory] = useState<DappCategory>('All');
  const [query, setQuery] = useState('');

  const listedByHederaId = useMemo(() => {
    const map = new Map<string, HederaToken>();
    for (const t of tokens) {
      map.set(t.hederaTokenId, t);
    }
    return map;
  }, [tokens]);

  const filteredDapps = useMemo(() => {
    const q = query.trim().toLowerCase();
    return HASHPACK_DAPPS.filter((dapp) => {
      if (category !== 'All' && dapp.category !== category) return false;
      if (!q) return true;
      return (
        dapp.name.toLowerCase().includes(q) ||
        dapp.summary.toLowerCase().includes(q) ||
        (dapp.primarySymbol?.toLowerCase().includes(q) ?? false) ||
        (dapp.primaryTokenId?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [category, query]);

  const handleTokenAction = (dapp: HashPackDapp) => {
    if (!dapp.primaryTokenId) return;
    const listed = listedByHederaId.get(dapp.primaryTokenId);
    if (listed) {
      onTradeTokenDoc(listed.id);
    } else {
      onListTokenId(dapp.primaryTokenId);
    }
  };

  return (
    <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-6 space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-800 pb-5">
        <div>
          <h1 className="text-2xl font-display font-semibold text-white">
            Popular HashPack Ecosystem dApps
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            Explore leading Hedera decentralized applications supported by HashPack and jump directly into trading or pricing their native HTS tokens on HashDelta.
          </p>
        </div>

        <div className="flex items-center gap-2 px-3 py-2 bg-[#111722] border border-slate-700 rounded-md w-full sm:w-72">
          <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search dApps or token ID..."
            className="w-full bg-transparent text-xs text-white placeholder:text-slate-500 focus:outline-none"
          />
        </div>
      </div>

      {/* Category Filter Tabs */}
      <div className="flex flex-wrap items-center gap-1.5 bg-[#111722] p-1 rounded-lg border border-slate-800 w-fit">
        {CATEGORIES.map((cat) => (
          <button
            key={cat}
            type="button"
            onClick={() => setCategory(cat)}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              category === cat
                ? 'bg-[#1C2536] text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            {cat}
          </button>
        ))}
      </div>

      {/* dApp Directory Grid */}
      {filteredDapps.length === 0 ? (
        <div className="py-12 text-center bg-[#111722] border border-slate-800 rounded-lg">
          <p className="text-sm text-slate-300">No HashPack dApps match your filter.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {filteredDapps.map((dapp) => {
            const listedToken = dapp.primaryTokenId
              ? listedByHederaId.get(dapp.primaryTokenId)
              : undefined;

            return (
              <div
                key={dapp.id}
                className="bg-[#111722] border border-slate-800 rounded-lg p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h2 className="text-base font-display font-semibold text-white">
                        {dapp.name}
                      </h2>
                      <div className="text-xs text-slate-400 mt-0.5">
                        {dapp.category}
                        <span aria-hidden="true"> · </span>
                        <span>HashPack Ready</span>
                      </div>
                    </div>
                    {dapp.primarySymbol && dapp.primaryTokenId && (
                      <div className="text-right font-mono">
                        <div className="text-xs font-semibold text-emerald-400">
                          {dapp.primarySymbol}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {dapp.primaryTokenId}
                        </div>
                      </div>
                    )}
                  </div>

                  <p className="text-xs text-slate-300 leading-relaxed">
                    {dapp.summary}
                  </p>
                </div>

                <div className="pt-3 border-t border-slate-800/80 flex items-center justify-between gap-3">
                  <a
                    href={dapp.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-medium text-slate-300 hover:text-white transition-colors"
                  >
                    Launch dApp
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </a>

                  {dapp.primaryTokenId && dapp.primarySymbol && (
                    <button
                      type="button"
                      onClick={() => handleTokenAction(dapp)}
                      className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                        listedToken
                          ? 'bg-emerald-400 hover:bg-emerald-300 text-slate-950'
                          : 'bg-[#0B0F17] hover:bg-slate-800 text-emerald-300 border border-slate-700'
                      }`}
                    >
                      {listedToken
                        ? `Trade ${dapp.primarySymbol}`
                        : `List ${dapp.primarySymbol}`}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
