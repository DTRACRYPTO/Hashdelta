import type { User } from 'firebase/auth';
import { ArrowUpRight, CheckCircle2, ShieldCheck, Wallet, X } from 'lucide-react';
import { useState } from 'react';
import { sanitizeExternalUrl } from '../lib/cryptoSecurity';
import {
  connectHederaWallet,
  detectChampagneExtension,
  detectHashPackExtension,
  getSavedChampagneRepoUrl,
  type ConnectedHederaWallet,
  type WalletProviderType,
} from '../lib/hederaWallets';
import { formatNumber, type HederaNetwork } from '../types/dex';

interface WalletConnectModalProps {
  isOpen: boolean;
  onClose: () => void;
  user: User | null;
  connectedWallet: ConnectedHederaWallet | null;
  onWalletConnected: (wallet: ConnectedHederaWallet) => void;
  onDisconnectWallet: () => void;
  onSignInGoogle: () => Promise<void>;
  onSignOutGoogle: () => Promise<void>;
}

export function WalletConnectModal({
  isOpen,
  onClose,
  user,
  connectedWallet,
  onWalletConnected,
  onDisconnectWallet,
  onSignInGoogle,
  onSignOutGoogle,
}: WalletConnectModalProps) {
  const [provider, setProvider] = useState<WalletProviderType>(
    connectedWallet?.provider || 'hashpack'
  );
  const [accountId, setAccountId] = useState(
    connectedWallet?.accountId || ''
  );
  const [network, setNetwork] = useState<HederaNetwork>(
    connectedWallet?.network || 'mainnet'
  );
  const [champagneUrl, setChampagneUrl] = useState(
    connectedWallet?.champagneRepoUrl || getSavedChampagneRepoUrl()
  );
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!isOpen) return null;

  const hashpackInstalled = detectHashPackExtension();
  const champagneInstalled = detectChampagneExtension();

  const handleConnectWallet = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await connectHederaWallet({
        provider,
        accountId,
        network,
        champagneRepoUrl: provider === 'champagne' ? champagneUrl : undefined,
      });
      onWalletConnected(res);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to connect wallet.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-lg bg-[#141923] border border-slate-700 rounded-lg shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
          <div>
            <h2 className="text-base font-display font-semibold text-white">
              Connect Hedera Wallet &amp; Trading Account
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Pair HashPack or Champagne Wallet for live Mirror Node balances, plus Google sign-in for P2P order settlement.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-white rounded cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-5">
          {/* Provider Switcher */}
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => setProvider('hashpack')}
              className={`p-3 rounded-md border text-left transition-colors cursor-pointer ${
                provider === 'hashpack'
                  ? 'bg-emerald-500/10 border-emerald-500 text-white'
                  : 'bg-[#0E131B] border-slate-800 text-slate-300 hover:border-slate-700'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold">HashPack</span>
                <span className="text-[11px] font-mono text-slate-400">
                  {hashpackInstalled ? 'Detected' : 'ID Pair'}
                </span>
              </div>
              <div className="text-[11px] text-slate-400 mt-1">
                Hedera web3 wallet &amp; HashConnect
              </div>
            </button>

            <button
              type="button"
              onClick={() => setProvider('champagne')}
              className={`p-3 rounded-md border text-left transition-colors cursor-pointer ${
                provider === 'champagne'
                  ? 'bg-amber-500/10 border-amber-400 text-white'
                  : 'bg-[#0E131B] border-slate-800 text-slate-300 hover:border-slate-700'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold">Champagne Wallet</span>
                <span className="text-[11px] font-mono text-slate-400">
                  {champagneInstalled ? 'Detected' : 'Repo Bridge'}
                </span>
              </div>
              <div className="text-[11px] text-slate-400 mt-1">
                Connect your Champagne Wallet repo
              </div>
            </button>
          </div>

          <form onSubmit={(e) => void handleConnectWallet(e)} className="space-y-4">
            <div className="grid grid-cols-3 gap-3">
              <div className="col-span-2 space-y-1.5">
                <label htmlFor="wallet-hedera-id" className="block text-xs text-slate-300">
                  Hedera Account ID (0.0.x)
                </label>
                <input
                  id="wallet-hedera-id"
                  type="text"
                  required
                  value={accountId}
                  onChange={(e) => setAccountId(e.target.value)}
                  placeholder="0.0.123456"
                  className="w-full px-3 py-2 bg-[#0E131B] border border-slate-700 focus:border-emerald-500 rounded-md text-sm font-mono text-white focus:outline-none"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="wallet-network" className="block text-xs text-slate-300">
                  Network
                </label>
                <select
                  id="wallet-network"
                  value={network}
                  onChange={(e) => setNetwork(e.target.value as HederaNetwork)}
                  className="w-full px-2.5 py-2 bg-[#0E131B] border border-slate-700 rounded-md text-sm text-white focus:outline-none"
                >
                  <option value="mainnet">Mainnet</option>
                  <option value="testnet">Testnet</option>
                </select>
              </div>
            </div>

            {provider === 'champagne' && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <label htmlFor="champagne-url" className="text-slate-300">
                    Champagne Wallet Repo / App URL
                  </label>
                  {(() => {
                    const safeUrl = sanitizeExternalUrl(champagneUrl);
                    return safeUrl ? (
                      <a
                        href={safeUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-amber-300 hover:text-amber-200"
                      >
                        Open Repo
                        <ArrowUpRight className="w-3 h-3" />
                      </a>
                    ) : null;
                  })()}
                </div>
                <input
                  id="champagne-url"
                  type="url"
                  value={champagneUrl}
                  onChange={(e) => setChampagneUrl(e.target.value)}
                  placeholder="https://champagne-wallet.netlify.app or GitHub repo URL"
                  className="w-full px-3 py-2 bg-[#0E131B] border border-slate-700 focus:border-amber-400 rounded-md text-xs font-mono text-white focus:outline-none"
                />
              </div>
            )}

            {connectedWallet && (
              <div className="p-3 bg-[#0E131B] border border-slate-800 rounded-md text-xs font-mono space-y-1">
                <div className="flex items-center justify-between">
                  <span className="text-emerald-400 inline-flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Paired: {connectedWallet.provider === 'champagne' ? 'Champagne Wallet' : 'HashPack'} ({connectedWallet.accountId})
                  </span>
                  <button
                    type="button"
                    onClick={onDisconnectWallet}
                    className="text-slate-400 hover:text-rose-400 cursor-pointer"
                  >
                    Disconnect
                  </button>
                </div>
                {connectedWallet.onChainSnapshot && (
                  <div className="text-slate-400">
                    On-Chain Balance: {formatNumber(connectedWallet.onChainSnapshot.hbarBalance, 4)} HBAR ·{' '}
                    {connectedWallet.onChainSnapshot.tokens.length} HTS tokens
                  </div>
                )}
              </div>
            )}

            {errorMsg && (
              <div className="p-2.5 text-xs text-rose-300 bg-rose-950/50 border border-rose-900 rounded-md">
                {errorMsg}
              </div>
            )}

            <button
              type="submit"
              disabled={busy}
              className="w-full inline-flex items-center justify-center gap-2 py-2.5 text-xs font-semibold bg-emerald-500 hover:bg-emerald-400 text-slate-950 rounded-md transition-colors cursor-pointer disabled:opacity-50"
            >
              <Wallet className="w-3.5 h-3.5" />
              {busy
                ? 'Syncing Hedera Mirror Node...'
                : `Connect ${provider === 'champagne' ? 'Champagne Wallet' : 'HashPack'}`}
            </button>
          </form>

          {/* Settlement Account (Firebase Auth) */}
          <div className="pt-4 border-t border-slate-800 flex items-center justify-between gap-4">
            <div className="space-y-0.5">
              <div className="text-xs font-semibold text-white inline-flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                Order Book Settlement Session
              </div>
              <div className="text-[11px] text-slate-400">
                {user
                  ? `Signed in as ${user.email || user.displayName}`
                  : 'Required to post limit orders, self-list tokens, or fill trades.'}
              </div>
            </div>
            {user ? (
              <button
                type="button"
                onClick={() => void onSignOutGoogle()}
                className="px-3 py-1.5 text-xs font-medium text-slate-300 bg-[#0E131B] hover:bg-slate-800 border border-slate-700 rounded-md whitespace-nowrap cursor-pointer"
              >
                Sign out
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void onSignInGoogle()}
                className="px-3.5 py-1.5 text-xs font-semibold text-slate-950 bg-slate-100 hover:bg-white rounded-md whitespace-nowrap cursor-pointer"
              >
                Sign in with Google
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
