import { HEDERA_ID_PATTERN, type HederaNetwork } from '../types/dex';

export interface MirrorTokenMetadata {
  hederaTokenId: string;
  symbol: string;
  name: string;
  decimals: number;
  totalSupply: string;
  treasuryAccountId: string;
  network: HederaNetwork;
  memo?: string;
}

export interface MirrorAccountInfo {
  accountId: string;
  hbarTinybars: number;
  hbarBalance: number;
  tokens: Array<{
    tokenId: string;
    balance: number;
  }>;
}

const MIRROR_BASE: Record<HederaNetwork, string> = {
  mainnet: 'https://mainnet-public.mirrornode.hedera.com/api/v1',
  testnet: 'https://testnet.mirrornode.hedera.com/api/v1',
};

export async function fetchHederaTokenMetadata(
  tokenId: string,
  network: HederaNetwork
): Promise<MirrorTokenMetadata> {
  const cleaned = tokenId.trim();
  if (!HEDERA_ID_PATTERN.test(cleaned)) {
    throw new Error('Token ID must follow Hedera format 0.0.12345');
  }

  const base = MIRROR_BASE[network];
  const response = await fetch(`${base}/tokens/${encodeURIComponent(cleaned)}`);
  if (!response.ok) {
    if (response.status === 404) {
      throw new Error(`Token ${cleaned} was not found on Hedera ${network}. You can still list it manually.`);
    }
    throw new Error(`Hedera mirror node returned HTTP ${response.status}`);
  }

  const data = (await response.json()) as {
    token_id?: string;
    symbol?: string;
    name?: string;
    decimals?: string | number;
    total_supply?: string;
    treasury_account_id?: string;
    memo?: string;
  };

  const decimalsNum = Number(data.decimals ?? 0);
  const safeDecimals = Number.isInteger(decimalsNum)
    ? Math.max(0, Math.min(18, decimalsNum))
    : 0;

  return {
    hederaTokenId: data.token_id || cleaned,
    symbol: (data.symbol || 'HTS').slice(0, 24),
    name: (data.name || `Hedera Token ${cleaned}`).slice(0, 64),
    decimals: safeDecimals,
    totalSupply: String(data.total_supply || '0').slice(0, 32),
    treasuryAccountId:
      data.treasury_account_id && HEDERA_ID_PATTERN.test(data.treasury_account_id)
        ? data.treasury_account_id
        : '0.0.2',
    network,
    memo: data.memo || '',
  };
}

export async function fetchHederaAccountSnapshot(
  accountId: string,
  network: HederaNetwork
): Promise<MirrorAccountInfo> {
  const cleaned = accountId.trim();
  if (!HEDERA_ID_PATTERN.test(cleaned)) {
    throw new Error('Account ID must follow Hedera format 0.0.12345');
  }
  const base = MIRROR_BASE[network];
  const response = await fetch(`${base}/accounts/${encodeURIComponent(cleaned)}`);
  if (!response.ok) {
    throw new Error(`Account ${cleaned} not found on Hedera ${network}`);
  }
  const data = (await response.json()) as {
    account?: string;
    balance?: {
      balance?: number;
      tokens?: Array<{ token_id: string; balance: number }>;
    };
  };
  const tinybars = Number(data.balance?.balance ?? 0);
  return {
    accountId: data.account || cleaned,
    hbarTinybars: tinybars,
    hbarBalance: tinybars / 100_000_000,
    tokens: (data.balance?.tokens ?? []).map((t) => ({
      tokenId: t.token_id,
      balance: Number(t.balance ?? 0),
    })),
  };
}

export function deriveDefaultHederaAccountId(uid: string): string {
  let hash = 0;
  for (let i = 0; i < uid.length; i++) {
    hash = (hash * 31 + uid.charCodeAt(i)) % 9_000_000;
  }
  return `0.0.${100000 + Math.abs(hash)}`;
}
