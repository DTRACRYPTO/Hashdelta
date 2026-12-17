import { Check, Copy, KeyRound, Lock, ShieldCheck, Unlock } from 'lucide-react';
import { useState } from 'react';
import autoInvestVaultSol from '../../contracts/AutoInvestVault.sol?raw';
import hashDeltaExchangeSol from '../../contracts/HashDeltaExchange.sol?raw';
import htsInterfaceSol from '../../contracts/interfaces/IHederaTokenService.sol?raw';
import premiumAccessPaywallSol from '../../contracts/PremiumAccessPaywall.sol?raw';
import priceDeskOracleSol from '../../contracts/PriceDeskOracle.sol?raw';
import quantumVaultAuthSol from '../../contracts/QuantumVaultAuth.sol?raw';
import {
  createTradeCommitment,
  decryptOrderMemo,
  encryptOrderMemo,
  evmAddressToHederaId,
  hederaIdToEvmAddress,
  type EncryptedOrderEnvelope,
} from '../lib/cryptoSecurity';
import {
  computeOrderQuantumDigest,
  generateQuantumMerkleVault,
  signWithQuantumVault,
  verifyQuantumSignature,
  type QuantumMerkleVault,
  type QuantumSignatureBundle,
} from '../lib/quantumCrypto';
import type { HederaToken } from '../types/dex';

interface ContractsViewProps {
  selectedToken: HederaToken | null;
  accountId: string;
}

type ContractFileKey = 'exchange' | 'autoinvest' | 'paywall' | 'quantum' | 'oracle' | 'hts';

const CONTRACT_SOURCES: Record<
  ContractFileKey,
  { filename: string; summary: string; code: string }
> = {
  exchange: {
    filename: 'contracts/HashDeltaExchange.sol',
    summary:
      'Non-custodial EtherDelta-style Hedera HTS Order Book DEX with QuantumVaultAuth post-quantum trading, strict-mode lock, reentrancy mutex, tinybar alignment, and commit-reveal MEV shield.',
    code: hashDeltaExchangeSol,
  },
  autoinvest: {
    filename: 'contracts/AutoInvestVault.sol',
    summary:
      'Non-custodial AI Auto-Invest Vault enforcing a strict 3%–10% minimum take-profit threshold on exits (MinimumReturnNotMet revert guard), delegated executor spend caps, and post-quantum owner escape hatch.',
    code: autoInvestVaultSol,
  },
  paywall: {
    filename: 'contracts/PremiumAccessPaywall.sol',
    summary:
      'On-chain 1 HBAR 30-day Deep Research Pass paywall with tinybar verification, multi-cycle renewal, and WOTS+ post-quantum treasury withdrawal.',
    code: premiumAccessPaywallSol,
  },
  quantum: {
    filename: 'contracts/QuantumVaultAuth.sol',
    summary:
      'Pure hash-based WOTS+ (w=16, 67 SHA-256 chains) + Indexed Merkle Tree authentication module immune to Shor’s algorithm with one-time leaf burn and root rotation.',
    code: quantumVaultAuthSol,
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

  // Post-Quantum WOTS+ Merkle Vault State (in-memory only, never persisted in plaintext)
  const [vaultDepth, setVaultDepth] = useState<number>(3);
  const [quantumVault, setQuantumVault] = useState<QuantumMerkleVault | null>(null);
  const [vaultBusy, setVaultBusy] = useState(false);
  const [pqOrderAmount, setPqOrderAmount] = useState('250');
  const [pqSignature, setPqSignature] = useState<QuantumSignatureBundle | null>(null);
  const [pqVerified, setPqVerified] = useState<boolean | null>(null);
  const [pqError, setPqError] = useState<string | null>(null);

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

  const handleGenerateVault = async () => {
    setVaultBusy(true);
    setPqError(null);
    setPqSignature(null);
    setPqVerified(null);
    try {
      const vault = await generateQuantumMerkleVault(vaultDepth);
      setQuantumVault(vault);
    } catch (err) {
      setPqError(err instanceof Error ? err.message : 'Failed to generate quantum vault.');
    } finally {
      setVaultBusy(false);
    }
  };

  const handleSignQuantumOrder = async () => {
    if (!quantumVault) return;
    setVaultBusy(true);
    setPqError(null);
    setPqVerified(null);
    try {
      const digestHex = await computeOrderQuantumDigest({
        hederaTokenId: selectedToken?.hederaTokenId || '0.0.731861',
        side: 'buy',
        priceHbar: selectedToken?.referencePriceHbar || 0.382,
        amount: Number(pqOrderAmount) || 250,
        makerAccountId: accountId,
        nonce: quantumVault.spentLeafIndices.length + 1,
      });
      const { bundle, updatedVault } = await signWithQuantumVault(quantumVault, digestHex);
      setQuantumVault(updatedVault);
      setPqSignature(bundle);
    } catch (err) {
      setPqError(err instanceof Error ? err.message : 'Quantum signing failed.');
    } finally {
      setVaultBusy(false);
    }
  };

  const handleVerifyQuantumOrder = async () => {
    if (!pqSignature) return;
    const valid = await verifyQuantumSignature(pqSignature);
    setPqVerified(valid);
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

  const remainingLeaves = quantumVault
    ? quantumVault.totalLeaves - quantumVault.spentLeafIndices.length
    : 0;

  return (
    <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-6 space-y-6">
      <div className="border-b border-slate-800 pb-5 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-display font-semibold text-white">
            Quantum-Resistant Hedera Contracts &amp; Encryption
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            Post-quantum WOTS+ SHA-256 Merkle signature verification on Hedera HSCS paired with Grover-resistant AES-256-GCM order sealing.
          </p>
        </div>
        <div className="inline-flex items-center gap-2 text-xs font-mono text-emerald-400">
          <ShieldCheck className="w-4 h-4" />
          <span>WOTS+ SHA-256 · Zero ECDSA Dependency · PBKDF2-SHA-512 + AES-256-GCM</span>
        </div>
      </div>

      {/* Safeguard Summary Strip */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-[#141923] border border-slate-800 rounded p-4 space-y-1.5">
          <div className="text-xs font-semibold text-white">
            Shor-Resistant WOTS+ Merkle Auth
          </div>
          <p className="text-xs text-slate-400 leading-relaxed">
            QuantumVaultAuth verifies 67-chain Winternitz SHA-256 signatures and burns each one-time leaf immediately to block key reuse.
          </p>
        </div>
        <div className="bg-[#141923] border border-slate-800 rounded p-4 space-y-1.5">
          <div className="text-xs font-semibold text-white">
            Quantum Strict Mode Account Lock
          </div>
          <p className="text-xs text-slate-400 leading-relaxed">
            Enabling quantumStrictMode disables legacy ECDSA fills and withdrawals for your address, requiring WOTS+ proofs even if ECDSA breaks.
          </p>
        </div>
        <div className="bg-[#141923] border border-slate-800 rounded p-4 space-y-1.5">
          <div className="text-xs font-semibold text-white">
            128-Bit Post-Quantum Symmetric Margin
          </div>
          <p className="text-xs text-slate-400 leading-relaxed">
            PBKDF2-SHA-512 (310,000 iterations), 256-bit salts, AES-256-GCM, and SHA-256 commit-reveal digests remain secure against Grover’s algorithm.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Quantum WOTS+ Vault, EVM Converter & AES-256-GCM Tool */}
        <div className="lg:col-span-5 space-y-5">
          {/* Interactive Post-Quantum WOTS+ Merkle Vault */}
          <div className="bg-[#141923] border border-slate-800 rounded p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-display font-semibold text-white">
                Post-Quantum WOTS+ Merkle Vault
              </h2>
              <KeyRound className="w-4 h-4 text-emerald-400" />
            </div>

            <div className="grid grid-cols-3 gap-2 items-end">
              <div className="col-span-2 space-y-1">
                <label htmlFor="pq-depth" className="block text-xs text-slate-300">
                  Tree Size (One-Time Signatures)
                </label>
                <select
                  id="pq-depth"
                  value={vaultDepth}
                  onChange={(e) => setVaultDepth(Number(e.target.value))}
                  className="w-full px-2.5 py-2 bg-[#0E131B] border border-slate-700 rounded text-xs font-mono text-white focus:outline-none"
                >
                  <option value={3}>Depth 3 · 8 WOTS+ Keys</option>
                  <option value={4}>Depth 4 · 16 WOTS+ Keys</option>
                </select>
              </div>
              <button
                type="button"
                disabled={vaultBusy}
                onClick={() => void handleGenerateVault()}
                className="py-2 px-3 text-xs font-semibold bg-emerald-500 hover:bg-emerald-400 text-slate-950 rounded cursor-pointer disabled:opacity-50"
              >
                {vaultBusy ? 'Generating...' : 'New Vault'}
              </button>
            </div>

            {quantumVault && (
              <div className="p-3 bg-[#0E131B] border border-slate-800 rounded text-[11px] font-mono space-y-2 break-all">
                <div className="flex justify-between text-slate-300">
                  <span>Merkle Root (registerQuantumRoot)</span>
                  <span className="text-emerald-400">
                    {remainingLeaves}/{quantumVault.totalLeaves} unspent
                  </span>
                </div>
                <div className="text-slate-200">{quantumVault.merkleRootHex}</div>

                <div className="pt-2 border-t border-slate-800 flex items-center gap-2">
                  <input
                    type="number"
                    min="1"
                    value={pqOrderAmount}
                    onChange={(e) => setPqOrderAmount(e.target.value)}
                    aria-label="Order amount to sign"
                    className="w-24 px-2 py-1.5 bg-[#141923] border border-slate-700 rounded text-xs text-white focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={vaultBusy || remainingLeaves === 0}
                    onClick={() => void handleSignQuantumOrder()}
                    className="flex-1 py-1.5 px-3 text-xs font-semibold bg-slate-100 hover:bg-white text-slate-950 rounded cursor-pointer disabled:opacity-50"
                  >
                    Sign {selectedToken?.symbol || 'SAUCE'} Order (WOTS+)
                  </button>
                </div>
              </div>
            )}

            {pqSignature && (
              <div className="p-3 bg-[#0E131B] border border-slate-800 rounded text-[11px] font-mono space-y-1.5 break-all">
                <div className="flex items-center justify-between text-slate-300">
                  <span>
                    Signed Leaf #{pqSignature.leafIndex} (Burned) · {pqSignature.wotsSignatureHex.length} chains
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleVerifyQuantumOrder()}
                    className="text-emerald-400 hover:text-emerald-300 font-sans font-semibold cursor-pointer"
                  >
                    Verify Proof
                  </button>
                </div>
                <div className="text-slate-400">
                  Order Digest: <span className="text-slate-200">{pqSignature.digestHex}</span>
                </div>
                <div className="text-slate-400">
                  Proof Siblings: {pqSignature.merkleProofHex.length} x bytes32
                </div>
                {pqVerified !== null && (
                  <div className={pqVerified ? 'text-emerald-400 font-sans font-medium' : 'text-rose-400 font-sans font-medium'}>
                    {pqVerified
                      ? 'Verified: WOTS+ leaf & Merkle proof match QuantumVaultAuth.sol root.'
                      : 'Verification failed.'}
                  </div>
                )}
              </div>
            )}

            {pqError && (
              <div className="p-2.5 text-xs text-rose-300 bg-rose-950/50 border border-rose-900 rounded">
                {pqError}
              </div>
            )}
          </div>

          {/* Hedera 0.0.x <-> EVM Address Converter */}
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
            {convError && <div className="text-xs text-rose-400">{convError}</div>}
          </div>

          {/* AES-256-GCM Memo & Commit-Reveal */}
          <form
            onSubmit={(e) => void handleEncrypt(e)}
            className="bg-[#141923] border border-slate-800 rounded p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-display font-semibold text-white">
                AES-256-GCM Memo &amp; Commit-Reveal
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
                Shared Trade Passphrase (PBKDF2-SHA-512 · 310k rounds)
              </label>
              <input
                id="memo-pass"
                type="password"
                minLength={8}
                required
                value={passphrase}
                onChange={(e) => setPassphrase(e.target.value)}
                placeholder="Min 8 characters (never leaves browser)"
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
                Encrypt &amp; Commit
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
            <div className="flex flex-wrap items-center gap-1.5">
              {(['exchange', 'autoinvest', 'paywall', 'quantum', 'oracle', 'hts'] as ContractFileKey[]).map((key) => (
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
          <div className="px-4 py-2 bg-[#111620] border-b border-slate-800 text-xs text-slate-300 flex flex-wrap items-center justify-between gap-2">
            <span>{CONTRACT_SOURCES[activeFile].summary}</span>
            <span className="text-[11px] font-mono text-slate-400">
              &copy; {new Date().getFullYear()} Safeth Ministries
            </span>
          </div>
          <pre className="p-4 text-[11px] font-mono text-slate-200 overflow-x-auto max-h-[680px] leading-relaxed">
            <code>{CONTRACT_SOURCES[activeFile].code}</code>
          </pre>
        </div>
      </div>
    </div>
  );
}
