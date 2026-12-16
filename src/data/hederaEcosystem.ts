export interface KnownHederaToken {
  hederaTokenId: string;
  symbol: string;
  name: string;
  suggestedPriceHbar: number;
  category: string;
}

export const KNOWN_HEDERA_TOKENS: KnownHederaToken[] = [
  {
    hederaTokenId: '0.0.456858',
    symbol: 'USDC',
    name: 'USD Coin (Hedera)',
    suggestedPriceHbar: 4.15,
    category: 'Stablecoin',
  },
  {
    hederaTokenId: '0.0.731861',
    symbol: 'SAUCE',
    name: 'SaucerSwap',
    suggestedPriceHbar: 0.38,
    category: 'DEX',
  },
  {
    hederaTokenId: '0.0.834116',
    symbol: 'HBARX',
    name: 'Stader HBARX',
    suggestedPriceHbar: 1.24,
    category: 'Liquid Staking',
  },
  {
    hederaTokenId: '0.0.4794920',
    symbol: 'PACK',
    name: 'HashPack',
    suggestedPriceHbar: 0.22,
    category: 'Wallet',
  },
  {
    hederaTokenId: '0.0.624505',
    symbol: 'DOVU',
    name: 'DOVU',
    suggestedPriceHbar: 0.018,
    category: 'Sustainability',
  },
  {
    hederaTokenId: '0.0.2283230',
    symbol: 'KARATE',
    name: 'Karate Combat',
    suggestedPriceHbar: 0.0125,
    category: 'Gaming',
  },
  {
    hederaTokenId: '0.0.968069',
    symbol: 'HST',
    name: 'HeadStarter',
    suggestedPriceHbar: 0.065,
    category: 'Launchpad',
  },
  {
    hederaTokenId: '0.0.1159074',
    symbol: 'GRELF',
    name: 'GRELF',
    suggestedPriceHbar: 0.85,
    category: 'Community',
  },
];

export type DappCategory =
  | 'All'
  | 'DeFi & DEX'
  | 'Staking & Lending'
  | 'NFTs & Creators'
  | 'Bridges & Tools';

export interface HashPackDapp {
  id: string;
  name: string;
  category: Exclude<DappCategory, 'All'>;
  summary: string;
  url: string;
  hashpackReady: boolean;
  primaryTokenId?: string;
  primarySymbol?: string;
}

export const HASHPACK_DAPPS: HashPackDapp[] = [
  {
    id: 'saucerswap',
    name: 'SaucerSwap',
    category: 'DeFi & DEX',
    summary: 'Flagship Hedera AMM DEX with V1/V2 concentrated liquidity pools, farming, and SAUCE staking.',
    url: 'https://www.saucerswap.finance',
    hashpackReady: true,
    primaryTokenId: '0.0.731861',
    primarySymbol: 'SAUCE',
  },
  {
    id: 'etaswap',
    name: 'EtaSwap',
    category: 'DeFi & DEX',
    summary: 'DEX aggregator routing swaps across Hedera liquidity pools for optimal execution rates.',
    url: 'https://etaswap.com',
    hashpackReady: true,
  },
  {
    id: 'bonzo',
    name: 'Bonzo Finance',
    category: 'Staking & Lending',
    summary: 'Non-custodial Hedera liquidity protocol for supplying HTS assets and borrowing against collateral.',
    url: 'https://bonzo.finance',
    hashpackReady: true,
    primaryTokenId: '0.0.456858',
    primarySymbol: 'USDC',
  },
  {
    id: 'stader',
    name: 'Stader Labs',
    category: 'Staking & Lending',
    summary: 'Liquid HBAR staking protocol issuing HBARX so staked balances remain composable across DeFi.',
    url: 'https://www.staderlabs.com/hedera/',
    hashpackReady: true,
    primaryTokenId: '0.0.834116',
    primarySymbol: 'HBARX',
  },
  {
    id: 'sentx',
    name: 'SentX',
    category: 'NFTs & Creators',
    summary: 'Hedera NFT marketplace and launchpad supporting collection offers and instant HashPack trading.',
    url: 'https://sentx.io',
    hashpackReady: true,
  },
  {
    id: 'kabila',
    name: 'Kabila',
    category: 'NFTs & Creators',
    summary: 'Creator launchpad, NFT marketplace, and community tooling built natively for Hedera.',
    url: 'https://www.kabila.app',
    hashpackReady: true,
  },
  {
    id: 'hashpack',
    name: 'HashPack Wallet',
    category: 'Bridges & Tools',
    summary: 'Primary Hedera web3 wallet, dApp browser, and HTS token association gateway.',
    url: 'https://www.hashpack.app',
    hashpackReady: true,
    primaryTokenId: '0.0.4794920',
    primarySymbol: 'PACK',
  },
  {
    id: 'hashport',
    name: 'Hashport',
    category: 'Bridges & Tools',
    summary: 'Interoperability bridge connecting Hedera HTS assets with Ethereum, Polygon, and EVM chains.',
    url: 'https://www.hashport.network',
    hashpackReady: true,
  },
  {
    id: 'headstarter',
    name: 'HeadStarter',
    category: 'DeFi & DEX',
    summary: 'Ecosystem launchpad and accelerator for new Hedera native projects and HTS token launches.',
    url: 'https://headstarter.org',
    hashpackReady: true,
    primaryTokenId: '0.0.968069',
    primarySymbol: 'HST',
  },
  {
    id: 'dovu',
    name: 'DOVU Earth',
    category: 'Bridges & Tools',
    summary: 'Verifiable ecological and carbon credit tokenization platform operating on Hedera.',
    url: 'https://dovu.earth',
    hashpackReady: true,
    primaryTokenId: '0.0.624505',
    primarySymbol: 'DOVU',
  },
  {
    id: 'hashscan',
    name: 'HashScan Explorer',
    category: 'Bridges & Tools',
    summary: 'Official Hedera ledger explorer for inspecting HTS Token IDs, accounts, and consensus timestamps.',
    url: 'https://hashscan.io/mainnet',
    hashpackReady: true,
  },
];
