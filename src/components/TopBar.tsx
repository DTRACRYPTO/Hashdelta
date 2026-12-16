import type { User } from 'firebase/auth';
import { Wallet } from 'lucide-react';
import type { ConnectedHederaWallet } from '../lib/hederaWallets';

export type AppTab = 'trade' | 'price-desk' | 'list-token' | 'balances' | 'contracts' | 'dapps';

interface TopBarProps {
  activeTab: AppTab;
  onSelectTab: (tab: AppTab) => void;
  user: User | null;
  connectedWallet: ConnectedHederaWallet | null;
  accountId: string;
  onOpenConnect: () => void;
}

const NAV_ITEMS: Array<{ id: AppTab; label: string }> = [
  { id: 'trade', label: 'Trade' },
  { id: 'price-desk', label: 'Price Desk' },
  { id: 'list-token', label: 'List Token' },
  { id: 'contracts', label: 'Contracts' },
  { id: 'dapps', label: 'dApps' },
];

export function TopBar({
  activeTab,
  onSelectTab,
  user,
  connectedWallet,
  accountId,
  onOpenConnect,
}: TopBarProps) {
  const walletLabel = connectedWallet
    ? `${connectedWallet.provider === 'champagne' ? 'Champagne' : 'HashPack'} · ${connectedWallet.accountId}`
    : user
      ? accountId
      : 'Connect Wallet';

  return (
    <header className="sticky top-0 z-30 bg-[#0B0F17]/95 backdrop-blur border-b border-slate-800">
      <div className="max-w-[1440px] mx-auto px-4 sm:px-6 h-13 flex items-center justify-between gap-8">
        {/* Zone 1: Single-element Wordmark */}
        <button
          type="button"
          onClick={() => onSelectTab('trade')}
          className="text-lg font-display font-bold tracking-tight text-white whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded"
        >
          HashDelta
        </button>

        {/* Zone 2: Clean single-line navigation links */}
        <nav aria-label="Primary" className="flex items-center gap-6 overflow-x-auto">
          {NAV_ITEMS.map((item) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                className={`relative py-3.5 text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:text-white ${
                  isActive
                    ? 'text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {item.label}
                {isActive && (
                  <span className="absolute inset-x-0 bottom-0 h-0.5 bg-emerald-500" />
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Single Primary Action (HashPack / Champagne / Account) */}
        <div className="shrink-0">
          <button
            type="button"
            onClick={onOpenConnect}
            className={`inline-flex items-center gap-2 px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              connectedWallet || user
                ? 'font-mono text-slate-100 bg-[#151C28] hover:bg-[#1C2536] border border-slate-700'
                : 'font-semibold text-slate-950 bg-emerald-400 hover:bg-emerald-300'
            }`}
          >
            <Wallet
              className={`w-3.5 h-3.5 ${
                connectedWallet || user ? 'text-emerald-400' : 'text-slate-950'
              }`}
            />
            <span>{walletLabel}</span>
          </button>
        </div>
      </div>
    </header>
  );
}
