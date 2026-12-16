import { HEDERA_ID_PATTERN, type HederaNetwork } from '../types/dex';
import { sanitizeExternalUrl } from './cryptoSecurity';
import { fetchHederaAccountSnapshot, type MirrorAccountInfo } from './hederaMirror';

export type WalletProviderType = 'hashpack' | 'champagne' | 'account';

export interface ConnectedHederaWallet {
  provider: WalletProviderType;
  accountId: string;
  network: HederaNetwork;
  champagneRepoUrl?: string;
  extensionDetected?: boolean;
  onChainSnapshot?: MirrorAccountInfo | null;
}

const STORAGE_KEY = 'hashdelta_connected_wallet_v1';
const CHAMPAGNE_URL_KEY = 'hashdelta_champagne_repo_url';

export function detectHashPackExtension(): boolean {
  if (typeof window === 'undefined') return false;
  const win = window as unknown as Record<string, unknown>;
  return Boolean(win.hashpack || win.hashconnect || win.hedera);
}

export function detectChampagneExtension(): boolean {
  if (typeof window === 'undefined') return false;
  const win = window as unknown as Record<string, unknown>;
  return Boolean(win.champagneWallet || win.champagne);
}

export function getSavedChampagneRepoUrl(): string {
  if (typeof window === 'undefined') return '';
  const stored = localStorage.getItem(CHAMPAGNE_URL_KEY) || '';
  return sanitizeExternalUrl(stored) || '';
}

export function saveChampagneRepoUrl(url: string): void {
  if (typeof window === 'undefined') return;
  const safe = sanitizeExternalUrl(url);
  if (safe) {
    localStorage.setItem(CHAMPAGNE_URL_KEY, safe);
  }
}

export function loadSavedWalletSession(): ConnectedHederaWallet | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ConnectedHederaWallet;
    if (!parsed.accountId || !HEDERA_ID_PATTERN.test(parsed.accountId)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveWalletSession(wallet: ConnectedHederaWallet | null): void {
  if (typeof window === 'undefined') return;
  if (!wallet) {
    localStorage.removeItem(STORAGE_KEY);
    return;
  }
  localStorage.setItem(STORAGE_KEY, JSON.stringify(wallet));
}

/**
 * Attempts handshake with an injected HashPack or Champagne Wallet provider if present,
 * then queries live Hedera Mirror Node balances for the paired 0.0.x account.
 */
export async function connectHederaWallet(params: {
  provider: WalletProviderType;
  accountId: string;
  network: HederaNetwork;
  champagneRepoUrl?: string;
}): Promise<ConnectedHederaWallet> {
  const cleanedId = params.accountId.trim();
  if (!HEDERA_ID_PATTERN.test(cleanedId)) {
    throw new Error('Enter a valid Hedera Account ID in 0.0.xxxxxx format.');
  }

  const win = typeof window !== 'undefined' ? (window as unknown as Record<string, unknown>) : {};
  let extensionDetected = false;

  if (params.provider === 'hashpack') {
    extensionDetected = detectHashPackExtension();
    const hp = win.hashpack as { connectToLocalWallet?: () => Promise<unknown> } | undefined;
    if (hp && typeof hp.connectToLocalWallet === 'function') {
      try {
        await hp.connectToLocalWallet();
      } catch {
        // Proceed with Mirror Node account pairing if user closes extension popup
      }
    }
  }

  if (params.provider === 'champagne') {
    extensionDetected = detectChampagneExtension();
    if (params.champagneRepoUrl) {
      saveChampagneRepoUrl(params.champagneRepoUrl);
    }
    const cw = win.champagneWallet as
      | { connect?: () => Promise<{ accountId?: string }> }
      | undefined;
    if (cw && typeof cw.connect === 'function') {
      try {
        await cw.connect();
      } catch {
        // Fall back to direct Hedera Account ID + Mirror Node sync
      }
    }
    // Broadcast pairing event for embedded Champagne Wallet tabs/iframes
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        const ch = new BroadcastChannel('champagne_wallet_bridge');
        ch.postMessage({
          type: 'HASHDELTA_PAIR_REQUEST',
          accountId: cleanedId,
          network: params.network,
          origin: window.location.origin,
        });
        ch.close();
      } catch {
        // Ignore if BroadcastChannel restricted
      }
    }
  }

  let snapshot: MirrorAccountInfo | null = null;
  try {
    snapshot = await fetchHederaAccountSnapshot(cleanedId, params.network);
  } catch {
    // Allow pairing even if testnet/new account is not yet funded on mirror node
    snapshot = null;
  }

  const connected: ConnectedHederaWallet = {
    provider: params.provider,
    accountId: cleanedId,
    network: params.network,
    champagneRepoUrl: params.champagneRepoUrl?.trim() || undefined,
    extensionDetected,
    onChainSnapshot: snapshot,
  };

  saveWalletSession(connected);
  return connected;
}
