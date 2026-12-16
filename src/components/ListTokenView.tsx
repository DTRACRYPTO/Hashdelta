import { ArrowUpRight, RefreshCw, Search } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { KNOWN_HEDERA_TOKENS } from '../data/hederaEcosystem';
import { fetchHederaTokenMetadata } from '../lib/hederaMirror';
import {
  formatNumber,
  formatSupply,
  HEDERA_ID_PATTERN,
  type HederaNetwork,
  type HederaToken,
} from '../types/dex';

interface ListTokenViewProps {
  tokens: HederaToken[];
  currentUid: string | null;
  prefillTokenId: string | null;
  onClearPrefill: () => void;
  onSignIn: () => Promise<void>;
  onSelfListToken: (params: {
    hederaTokenId: string;
    symbol: string;
    name: string;
    decimals: number;
    totalSupply: string;
    treasuryAccountId: string;
    referencePriceHbar: number;
    network: HederaNetwork;
    description: string;
  }) => Promise<string>;
  onSelectAndTrade: (tokenDocId: string) => void;
  onSelectAndPrice: (tokenDocId: string) => void;
}

export function ListTokenView({
  tokens,
  currentUid,
  prefillTokenId,
  onClearPrefill,
  onSignIn,
  onSelfListToken,
  onSelectAndTrade,
  onSelectAndPrice,
}: ListTokenViewProps) {
  const [tokenId, setTokenId] = useState('');
  const [network, setNetwork] = useState<HederaNetwork>('mainnet');
  const [symbol, setSymbol] = useState('');
  const [name, setName] = useState('');
  const [decimals, setDecimals] = useState('6');
  const [totalSupply, setTotalSupply] = useState('1000000000');
  const [treasuryAccountId, setTreasuryAccountId] = useState('0.0.2');
  const [referencePriceHbar, setReferencePriceHbar] = useState('1.0');
  const [description, setDescription] = useState('');
  const [fetching, setFetching] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [directorySearch, setDirectorySearch] = useState('');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const handleMirrorLookup = async (overrideId?: string, suggestedPrice?: number) => {
    const idToLookup = (overrideId ?? tokenId).trim();
    if (!HEDERA_ID_PATTERN.test(idToLookup)) {
      setFeedback({ type: 'err', text: 'Enter a valid Hedera Token ID (e.g. 0.0.456858).' });
      return;
    }
    setFetching(true);
    setFeedback(null);
    try {
      const meta = await fetchHederaTokenMetadata(idToLookup, network);
      setTokenId(meta.hederaTokenId);
      setSymbol(meta.symbol);
      setName(meta.name);
      setDecimals(String(meta.decimals));
      setTotalSupply(meta.totalSupply);
      setTreasuryAccountId(meta.treasuryAccountId);
      if (suggestedPrice) setReferencePriceHbar(String(suggestedPrice));
      setFeedback({
        type: 'ok',
        text: `Loaded ${meta.symbol} (${meta.name}) from Hedera ${network} Mirror Node.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Mirror node lookup failed.',
      });
    } finally {
      setFetching(false);
    }
  };

  useEffect(() => {
    if (prefillTokenId) {
      setTokenId(prefillTokenId);
      const match = KNOWN_HEDERA_TOKENS.find((t) => t.hederaTokenId === prefillTokenId);
      if (match) {
        setSymbol(match.symbol);
        setName(match.name);
        setReferencePriceHbar(String(match.suggestedPriceHbar));
      }
      void handleMirrorLookup(prefillTokenId, match?.suggestedPriceHbar);
      onClearPrefill();
    }
  }, [prefillTokenId]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setFeedback(null);
    try {
      const docId = await onSelfListToken({
        hederaTokenId: tokenId,
        symbol,
        name,
        decimals: Number(decimals) || 0,
        totalSupply,
        treasuryAccountId,
        referencePriceHbar: Number(referencePriceHbar),
        network,
        description,
      });
      setFeedback({
        type: 'ok',
        text: `Token ${symbol.toUpperCase()} (${tokenId}) is now live for peer-to-peer trading.`,
      });
      onSelectAndTrade(docId);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to self-list token.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const filteredDirectory = useMemo(() => {
    const q = directorySearch.trim().toLowerCase();
    if (!q) return tokens;
    return tokens.filter(
      (t) =>
        t.symbol.toLowerCase().includes(q) ||
        t.name.toLowerCase().includes(q) ||
        t.hederaTokenId.toLowerCase().includes(q)
    );
  }, [tokens, directorySearch]);

  const listedIds = new Set(tokens.map((t) => t.hederaTokenId));

  return (
    <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-6 space-y-6">
      <div className="border-b border-slate-800 pb-5">
        <h1 className="text-2xl font-display font-semibold text-white">
          Permissionless Hedera Token Self-Listing
        </h1>
        <p className="text-sm text-slate-400 mt-1">
          Any Hedera Token Service (HTS) ID in 0.0.x format can be self-listed with live Mirror Node metadata and an initial HBAR reference price.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Self-Listing Form */}
        <div className="lg:col-span-5 bg-[#111722] border border-slate-800 rounded-lg p-5 space-y-5">
          <div>
            <div className="text-xs font-medium text-slate-300 mb-2">
              Quick-Fill Real Hedera Mainnet Tokens
            </div>
            <div className="flex flex-wrap gap-1.5">
              {KNOWN_HEDERA_TOKENS.map((preset) => {
                const already = listedIds.has(preset.hederaTokenId);
                return (
                  <button
                    key={preset.hederaTokenId}
                    type="button"
                    onClick={() => {
                      setNetwork('mainnet');
                      setTokenId(preset.hederaTokenId);
                      setSymbol(preset.symbol);
                      setName(preset.name);
                      setReferencePriceHbar(String(preset.suggestedPriceHbar));
                      void handleMirrorLookup(preset.hederaTokenId, preset.suggestedPriceHbar);
                    }}
                    className={`px-2.5 py-1 text-xs font-mono rounded border transition-colors cursor-pointer ${
                      already
                        ? 'bg-[#0B0F17] border-slate-800 text-slate-500'
                        : 'bg-[#0B0F17] hover:bg-slate-800 border-slate-700 text-slate-200'
                    }`}
                  >
                    {preset.symbol} · {preset.hederaTokenId}
                  </button>
                );
              })}
            </div>
          </div>

          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
            <div className="grid grid-cols-3 gap-3">
              <div className="col-span-2 space-y-1.5">
                <label htmlFor="hts-token-id" className="block text-xs text-slate-300">
                  Hedera Token ID (0.0.x)
                </label>
                <input
                  id="hts-token-id"
                  type="text"
                  required
                  value={tokenId}
                  onChange={(e) => setTokenId(e.target.value)}
                  placeholder="0.0.456858"
                  className="w-full px-3 py-2 bg-[#0B0F17] border border-slate-700 focus:border-emerald-500 rounded-md text-sm font-mono text-white focus:outline-none"
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="hts-network" className="block text-xs text-slate-300">
                  Network
                </label>
                <select
                  id="hts-network"
                  value={network}
                  onChange={(e) => setNetwork(e.target.value as HederaNetwork)}
                  className="w-full px-2.5 py-2 bg-[#0B0F17] border border-slate-700 rounded-md text-sm text-white focus:outline-none"
                >
                  <option value="mainnet">Mainnet</option>
                  <option value="testnet">Testnet</option>
                </select>
              </div>
            </div>

            <button
              type="button"
              disabled={fetching}
              onClick={() => void handleMirrorLookup()}
              className="w-full inline-flex items-center justify-center gap-2 py-2 text-xs font-medium text-emerald-300 bg-[#0B0F17] hover:bg-slate-800 border border-slate-700 rounded-md transition-colors cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${fetching ? 'animate-spin' : ''}`} />
              {fetching ? 'Querying Hedera Mirror Node...' : 'Fetch Metadata from Hedera Mirror Node'}
            </button>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label htmlFor="hts-symbol" className="block text-xs text-slate-300">
                  Symbol
                </label>
                <input
                  id="hts-symbol"
                  type="text"
                  required
                  maxLength={24}
                  value={symbol}
                  onChange={(e) => setSymbol(e.target.value)}
                  placeholder="SAUCE"
                  className="w-full px-3 py-2 bg-[#0B0F17] border border-slate-700 rounded-md text-sm font-mono text-white focus:outline-none"
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="hts-name" className="block text-xs text-slate-300">
                  Token Name
                </label>
                <input
                  id="hts-name"
                  type="text"
                  required
                  maxLength={64}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="SaucerSwap"
                  className="w-full px-3 py-2 bg-[#0B0F17] border border-slate-700 rounded-md text-sm text-white focus:outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div className="space-y-1.5">
                <label htmlFor="hts-decimals" className="block text-xs text-slate-300">
                  Decimals
                </label>
                <input
                  id="hts-decimals"
                  type="number"
                  min={0}
                  max={18}
                  value={decimals}
                  onChange={(e) => setDecimals(e.target.value)}
                  className="w-full px-3 py-2 bg-[#0B0F17] border border-slate-700 rounded-md text-sm font-mono text-white focus:outline-none"
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="hts-supply" className="block text-xs text-slate-300">
                  Total Supply
                </label>
                <input
                  id="hts-supply"
                  type="text"
                  maxLength={32}
                  value={totalSupply}
                  onChange={(e) => setTotalSupply(e.target.value)}
                  className="w-full px-3 py-2 bg-[#0B0F17] border border-slate-700 rounded-md text-sm font-mono text-white focus:outline-none"
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="hts-price" className="block text-xs text-slate-300">
                  Initial Price (HBAR)
                </label>
                <input
                  id="hts-price"
                  type="number"
                  step="any"
                  min="0.000001"
                  required
                  value={referencePriceHbar}
                  onChange={(e) => setReferencePriceHbar(e.target.value)}
                  className="w-full px-3 py-2 bg-[#0B0F17] border border-slate-700 rounded-md text-sm font-mono text-white focus:outline-none"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="hts-notes" className="block text-xs text-slate-300">
                Notes (Optional)
              </label>
              <input
                id="hts-notes"
                type="text"
                maxLength={280}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Native HTS token metadata or project context"
                className="w-full px-3 py-2 bg-[#0B0F17] border border-slate-700 rounded-md text-sm text-white focus:outline-none"
              />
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
                Connect Account to Self-List
              </button>
            ) : (
              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 text-sm font-semibold bg-emerald-400 hover:bg-emerald-300 text-slate-950 rounded-md transition-colors cursor-pointer disabled:opacity-50"
              >
                {submitting ? 'Listing Token...' : 'Self-List Token on HashDelta'}
              </button>
            )}
          </form>
        </div>

        {/* Listed Token Directory */}
        <div className="lg:col-span-7 bg-[#111722] border border-slate-800 rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-sm font-display font-semibold text-white">
              Self-Listed Hedera Tokens ({tokens.length})
            </h2>
            <div className="flex items-center gap-2 px-3 py-1.5 bg-[#0B0F17] border border-slate-700 rounded-md w-full sm:w-64">
              <Search className="w-3.5 h-3.5 text-slate-400" />
              <input
                type="text"
                value={directorySearch}
                onChange={(e) => setDirectorySearch(e.target.value)}
                placeholder="Filter by ID or symbol..."
                className="w-full bg-transparent text-xs text-white placeholder:text-slate-500 focus:outline-none"
              />
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-800 text-[11px] text-slate-400">
                  <th className="py-2.5 px-4 font-medium">Token</th>
                  <th className="py-2.5 px-3 font-medium">Hedera ID</th>
                  <th className="py-2.5 px-3 font-medium text-right">Supply</th>
                  <th className="py-2.5 px-3 font-medium text-right">Anchor Price</th>
                  <th className="py-2.5 px-4 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60 text-xs">
                {filteredDirectory.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-10 px-4 text-center text-slate-500">
                      No tokens match your filter. Use the form on the left to self-list any 0.0.x Hedera Token ID.
                    </td>
                  </tr>
                ) : (
                  filteredDirectory.map((t) => (
                    <tr key={t.id} className="hover:bg-slate-800/30">
                      <td className="py-3 px-4">
                        <div className="font-semibold text-white">{t.symbol}</div>
                        <div className="text-[11px] text-slate-400">{t.name}</div>
                      </td>
                      <td className="py-3 px-3 font-mono text-slate-300">
                        <div>{t.hederaTokenId}</div>
                        <div className="text-[11px] text-slate-500">{t.network}</div>
                      </td>
                      <td className="py-3 px-3 text-right font-mono text-slate-300">
                        {formatSupply(t.totalSupply, t.decimals)}
                      </td>
                      <td className="py-3 px-3 text-right font-mono text-emerald-400">
                        {formatNumber(t.referencePriceHbar, 6)} HBAR
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap space-x-2">
                        <button
                          type="button"
                          onClick={() => onSelectAndPrice(t.id)}
                          className="px-2.5 py-1 text-[11px] font-medium text-slate-200 bg-[#0B0F17] hover:bg-slate-800 border border-slate-700 rounded cursor-pointer"
                        >
                          Set Price
                        </button>
                        <button
                          type="button"
                          onClick={() => onSelectAndTrade(t.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-slate-950 bg-emerald-400 hover:bg-emerald-300 rounded cursor-pointer"
                        >
                          Trade
                          <ArrowUpRight className="w-3 h-3" />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
