import { Check, Copy, Lock, ShieldCheck, Unlock } from 'lucide-react';
import { useState } from 'react';
import hashDeltaExchangeSol from '../../contracts/HashDeltaExchange.sol?raw';
import htsInterfaceSol from '../../contracts/interfaces/IHederaTokenService.sol?raw';
import priceDeskOracleSol from '../../contracts/PriceDeskOracle.sol?raw';
import {
  createTradeCommitment,
  decryptOrderMemo,
  encryptOrderMemo,
  evmAddressToHederaId,
  hederaIdToEvmAddress,
  type EncryptedOrderEnvelope,
} from '../lib/cryptoSecurity';
import type { HederaToken } from '../types/dex';

interface ContractsViewProps {
  selectedToken: HederaToken | null;
  accountId: string;
}

type ContractFileKey = 'exchange' | 'oracle' | 'hts';

const CONTRACT_SOURCES: Record<
  ContractFileKey,
  { filename: string; summary: string; code: string }
> = {
  exchange: {
    filename: 'contracts/HashDeltaExchange.sol',
    summary:
      'Non-custodial EtherDelta-style Hedera HTS Order Book DEX with reentrancy mutex, tinybar alignment, EIP-2 low-s signature verification, and commit-reveal MEV protection.',
    code: hashDeltaExchangeSol,
  },
  oracle: {
    filename: 'contracts/PriceDeskOracle.sol',
    summary:
      'On-chain Price Desk oracle storing anchor prices, spread bounds, monotonic nonces, and encrypted desk configuration hashes.',
    code: priceDeskOracleSol,
  },
  hts: {
    filename: 'contracts/interfaces/IHederaTokenService.sol',
    summary:
      'Minimal Hedera Token Service (0x167) system contract interface for permissionless token association and HTS transfers.',
    code: htsInterfaceSol,
  },
};

export function ContractsView({ selectedToken, accountId }: ContractsViewProps) {
  const [activeFile, setActiveFile] = useState<ContractFileKey>('exchange');
  const [copied, setCopied] = useState(false);

  // Hedera 0.0.x <-> EVM Address Converter
  const [hederaInput, setHederaInput] = useState(
    selectedToken?.hederaTokenId || '0.0.731861'
  );
  const [evmResult, setEvmResult] = useState(() => {
    try {
      return hederaIdToEvmAddress(selectedToken?.hederaTokenId || '0.0.731861');
    } catch {
      return '';
    }
  });
  const [convError, setConvError] = useState<string | null>(null);

  // AES-256-GCM Encrypted Order Memo & Commit-Reveal Tool
  const [memoPlaintext, setMemoPlaintext] = useState(
    'OTC settlement memo: Prefer partial fills >= 100 tokens.'
  );
  const [passphrase, setPassphrase] = useState('');
  const [envelope, setEnvelope] = useState<EncryptedOrderEnvelope | null>(null);
  const [decryptedText, setDecryptedText] = useState<string | null>(null);
  const [commitment, setCommitment] = useState<{
    revealSaltHex: string;
    commitmentHex: string;
  } | null>(null);
  const [cryptoError, setCryptoError] = useState<string | null>(null);

  const handleConvertToEvm = () => {
    setConvError(null);
    try {
      setEvmResult(hederaIdToEvmAddress(hederaInput));
    } catch (err) {
      setConvError(err instanceof Error ? err.message : 'Conversion failed.');
    }
  };

  const handleConvertToHedera = () => {
    setConvError(null);
    try {
      setHederaInput(evmAddressToHederaId(evmResult));
    } catch (err) {
      setConvError(err instanceof Error ? err.message : 'Conversion failed.');
    }
  };

  const handleEncrypt = async (e: React.FormEvent) => {
    e.preventDefault();
    setCryptoError(null);
    setDecryptedText(null);
    try {
      const env = await encryptOrderMemo(memoPlaintext, passphrase);
      setEnvelope(env);
      const comm = await createTradeCommitment({
        hederaTokenId: selectedToken?.hederaTokenId || '0.0.731861',
        priceHbar: selectedToken?.referencePriceHbar || 0.382,
        amount: 100,
        takerAccountId: accountId,
      });
      setCommitment(comm);
    } catch (err) {
      setCryptoError(err instanceof Error ? err.message : 'Encryption failed.');
    }
  };

  const handleDecrypt = async () => {
    if (!envelope) return;
    setCryptoError(null);
    try {
      const text = await decryptOrderMemo(envelope, passphrase);
      setDecryptedText(text);
    } catch (err) {
      setCryptoError(err instanceof Error ? err.message : 'Decryption failed.');
    }
  };

  const handleCopyContract = async () => {
    try {
      await navigator.clipboard.writeText(CONTRACT_SOURCES[activeFile].code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard blocked
    }
  };

  return (
    <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-6 space-y-6">
      <div className="border-b border-slate-800 pb-5 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-display font-semibold text-white">
            Hedera Smart Contracts &amp; Order Encryption
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            Exploit-hardened Hedera HSCS Solidity contracts with HTS precompile (0x167) integration, tinybar rounding guards, and client-side AES-256-GCM commit-reveal sealing.
          </p>
        </div>
        <div className="inline-flex items-center gap-2 text-xs font-mono text-emerald-400">
          <ShieldCheck className="w-4 h-4" />
          <span>Solidity 0.8.24 · HTS 0x167 · Web Crypto AES-256-GCM</span>
        </div>
      </div>

      {/* Safeguard Summary Strip */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-[#141923] border border-slate-800 rounded p-4 space-y-1.5">
          <div className="text-xs font-semibold text-white">
            Reentrancy &amp; Always-Open Withdrawals
          </div>
          <p className="text-xs text-slate-400 leading-relaxed">
            Strict CEI state ordering and mutex lock on all deposits, fills, and withdrawals. Pause mode never blocks HBAR or HTS withdrawals.
          </p>
        </div>
        <div className="bg-[#141923] border border-slate-800 rounded p-4 space-y-1.5">
          <div className="text-xs font-semibold text-white">
            EIP-2 Low-s &amp; Tinybar Precision
          </div>
          <p className="text-xs text-slate-400 leading-relaxed">
            Rejects signature malleability, cross-contract replay, zero-output dust trades, and non-tinybar-aligned HBAR amounts.
          </p>
        </div>
        <div className="bg-[#141923] border border-slate-800 rounded p-4 space-y-1.5">
          <div className="text-xs font-semibold text-white">
            AES-256-GCM &amp; Commit-Reveal Shield
          </div>
          <p className="text-xs text-slate-400 leading-relaxed">
            Encrypt OTC order notes locally with PBKDF2-derived keys and anchor SHA-256 commitments via commitTrade / tradeWithReveal.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: HTS EVM Converter & AES-256-GCM Encryption Workbench */}
        <div className="lg:col-span-5 space-y-5">
          <div className="bg-[#141923] border border-slate-800 rounded p-5 space-y-4">
            <h2 className="text-sm font-display font-semibold text-white">
              Hedera Token ID &harr; EVM Address Converter
            </h2>
            <div className="space-y-2">
              <label htmlFor="conv-hedera" className="block text-xs text-slate-300">
                Hedera Token / Account ID (0.0.x)
              </label>
              <div className="flex gap-2">
                <input
                  id="conv-hedera"
                  type="text"
                  value={hederaInput}
                  onChange={(e) => setHederaInput(e.target.value)}
                  className="flex-1 px-3 py-2 bg-[#0E131B] border border-slate-700 rounded text-xs font-mono text-white focus:outline-none"
                />
                <button
                  type="button"
                  onClick={handleConvertToEvm}
                  className="px-3 py-2 text-xs font-semibold bg-emerald-500 hover:bg-emerald-400 text-slate-950 rounded cursor-pointer"
                >
                  To EVM
                </button>
              </div>
            </div>
            <div className="space-y-2">
              <label htmlFor="conv-evm" className="block text-xs text-slate-300">
                Hedera HSCS Long-Zero EVM Address
              </label>
              <div className="flex gap-2">
                <input
                  id="conv-evm"
                  type="text"
                  value={evmResult}
                  onChange={(e) => setEvmResult(e.target.value)}
                  className="flex-1 px-3 py-2 bg-[#0E131B] border border-slate-700 rounded text-xs font-mono text-slate-200 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={handleConvertToHedera}
                  className="px-3 py-2 text-xs font-medium text-slate-200 bg-[#0E131B] hover:bg-slate-800 border border-slate-700 rounded cursor-pointer"
                >
                  To 0.0.x
                </button>
              </div>
            </div>
            {convError && (
              <div className="text-xs text-rose-400">{convError}</div>
            )}
          </div>

          <form
            onSubmit={(e) => void handleEncrypt(e)}
            className="bg-[#141923] border border-slate-800 rounded p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-display font-semibold text-white">
                AES-256-GCM Order Memo &amp; Commit-Reveal
              </h2>
              <Lock className="w-4 h-4 text-emerald-400" />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="memo-plain" className="block text-xs text-slate-300">
                Private Order / OTC Memo
              </label>
              <textarea
                id="memo-plain"
                rows={2}
                value={memoPlaintext}
                onChange={(e) => setMemoPlaintext(e.target.value)}
                className="w-full px-3 py-2 bg-[#0E131B] border border-slate-700 rounded text-xs text-white focus:outline-none"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="memo-pass" className="block text-xs text-slate-300">
                Shared Trade Passphrase (min 8 chars, never leaves browser)
              </label>
              <input
                id="memo-pass"
                type="password"
                minLength={8}
                required
                value={passphrase}
                onChange={(e) => setPassphrase(e.target.value)}
                placeholder="Enter shared OTC passphrase"
                className="w-full px-3 py-2 bg-[#0E131B] border border-slate-700 rounded text-xs text-white focus:outline-none"
              />
            </div>

            {cryptoError && (
              <div className="p-2.5 text-xs text-rose-300 bg-rose-950/50 border border-rose-900 rounded">
                {cryptoError}
              </div>
            )}

            <div className="flex gap-2">
              <button
                type="submit"
                className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 text-xs font-semibold bg-emerald-500 hover:bg-emerald-400 text-slate-950 rounded cursor-pointer"
              >
                <Lock className="w-3.5 h-3.5" />
                Encrypt &amp; Generate Commitment
              </button>
              {envelope && (
                <button
                  type="button"
                  onClick={() => void handleDecrypt()}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-200 bg-[#0E131B] hover:bg-slate-800 border border-slate-700 rounded cursor-pointer"
                >
                  <Unlock className="w-3.5 h-3.5" />
                  Verify Decrypt
                </button>
              )}
            </div>

            {envelope && (
              <div className="p-3 bg-[#0E131B] border border-slate-800 rounded text-[11px] font-mono space-y-1.5 break-all">
                <div className="text-slate-400">
                  encryptedMemoHash: <span className="text-emerald-400">{envelope.payloadHashHex}</span>
                </div>
                <div className="text-slate-400">
                  AES Ciphertext: <span className="text-slate-200">{envelope.ciphertextB64}</span>
                </div>
                {commitment && (
                  <div className="text-slate-400">
                    Commit-Reveal Digest: <span className="text-amber-300">{commitment.commitmentHex}</span>
                  </div>
                )}
                {decryptedText !== null && (
                  <div className="text-emerald-300 pt-1 border-t border-slate-800 font-sans">
                    Decrypted Verified: {decryptedText}
                  </div>
                )}
              </div>
            )}
          </form>
        </div>

        {/* Right: Solidity Source Inspector */}
        <div className="lg:col-span-7 bg-[#141923] border border-slate-800 rounded overflow-hidden">
          <div className="px-4 py-2.5 border-b border-slate-800 bg-[#181F2B] flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              {(['exchange', 'oracle', 'hts'] as ContractFileKey[]).map((key) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setActiveFile(key)}
                  className={`px-3 py-1 text-xs font-medium rounded transition-colors cursor-pointer ${
                    activeFile === key
                      ? 'bg-[#0E131B] text-white border border-slate-700'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {CONTRACT_SOURCES[key].filename.split('/').pop()}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => void handleCopyContract()}
              className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium text-slate-200 bg-[#0E131B] hover:bg-slate-800 border border-slate-700 rounded cursor-pointer"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? 'Copied' : 'Copy Solidity'}
            </button>
          </div>
          <div className="px-4 py-2 bg-[#111620] border-b border-slate-800 text-xs text-slate-300">
            {CONTRACT_SOURCES[activeFile].summary}
          </div>
          <pre className="p-4 text-[11px] font-mono text-slate-200 overflow-x-auto max-h-[560px] leading-relaxed">
            <code>{CONTRACT_SOURCES[activeFile].code}</code>
          </pre>
        </div>
      </div>
    </div>
  );
}
