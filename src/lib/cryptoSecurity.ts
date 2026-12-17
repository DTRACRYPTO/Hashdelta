import { HEDERA_ID_PATTERN } from '../types/dex';

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function bytesToHex(bytes: Uint8Array): string {
  return (
    '0x' +
    Array.from(bytes)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')
  );
}

/**
 * Converts a Hedera entity ID (0.0.N) to its canonical 20-byte EVM long-zero address.
 */
export function hederaIdToEvmAddress(hederaId: string): string {
  const cleaned = hederaId.trim();
  if (!HEDERA_ID_PATTERN.test(cleaned)) {
    throw new Error('Invalid Hedera ID format (expected 0.0.x).');
  }
  const parts = cleaned.split('.');
  const num = BigInt(parts[2]);
  if (num < 0n || num > 0xffffffffffffffffn) {
    throw new Error('Hedera entity number out of 64-bit bounds.');
  }
  const hex = num.toString(16).padStart(40, '0');
  return `0x${hex}`;
}

/**
 * Converts a 20-byte Hedera long-zero EVM address back into 0.0.N notation.
 */
export function evmAddressToHederaId(evmAddress: string): string {
  const cleaned = evmAddress.trim().toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(cleaned)) {
    throw new Error('Invalid 40-hex-character EVM address.');
  }
  if (!cleaned.startsWith('0x000000000000000000000000')) {
    throw new Error('Address is a non-long-zero ECDSA/EVM alias; look up via Mirror Node.');
  }
  const num = BigInt(cleaned);
  return `0.0.${num.toString(10)}`;
}

async function deriveAesKey(passphrase: string, salt: Uint8Array): Promise<CryptoKey> {
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    textEncoder.encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt as unknown as BufferSource,
      iterations: 310_000,
      hash: 'SHA-512',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export interface EncryptedOrderEnvelope {
  version: 'AES-256-GCM-PBKDF2-SHA512';
  saltB64: string;
  ivB64: string;
  ciphertextB64: string;
  payloadHashHex: string; // 32-byte SHA-256 digest suitable for encryptedMemoHash in Solidity
}

/**
 * Encrypts sensitive order/OTC settlement payloads locally using Grover-resistant AES-256-GCM.
 */
export async function encryptOrderMemo(
  plaintext: string,
  passphrase: string
): Promise<EncryptedOrderEnvelope> {
  if (!passphrase || passphrase.length < 8) {
    throw new Error('Passphrase must be at least 8 characters for AES-256-GCM derivation.');
  }
  const salt = crypto.getRandomValues(new Uint8Array(32));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAesKey(passphrase, salt);

  const cipherBuf = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as unknown as BufferSource },
    key,
    textEncoder.encode(plaintext)
  );
  const ciphertextBytes = new Uint8Array(cipherBuf);
  const digestBuf = await crypto.subtle.digest(
    'SHA-256',
    ciphertextBytes as unknown as BufferSource
  );

  return {
    version: 'AES-256-GCM-PBKDF2-SHA512',
    saltB64: bytesToBase64(salt),
    ivB64: bytesToBase64(iv),
    ciphertextB64: bytesToBase64(ciphertextBytes),
    payloadHashHex: bytesToHex(new Uint8Array(digestBuf)),
  };
}

/**
 * Decrypts an AES-256-GCM envelope produced by encryptOrderMemo.
 */
export async function decryptOrderMemo(
  envelope: EncryptedOrderEnvelope,
  passphrase: string
): Promise<string> {
  const salt = base64ToBytes(envelope.saltB64);
  const iv = base64ToBytes(envelope.ivB64);
  const ciphertext = base64ToBytes(envelope.ciphertextB64);
  const key = await deriveAesKey(passphrase, salt);

  try {
    const plainBuf = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv as unknown as BufferSource },
      key,
      ciphertext as unknown as BufferSource
    );
    return textDecoder.decode(plainBuf);
  } catch {
    throw new Error('Decryption failed: invalid passphrase or tampered ciphertext.');
  }
}

/**
 * Generates a cryptographic reveal salt and SHA-256 commitment digest
 * for front-running-resistant Commit-Reveal trading.
 */
export async function createTradeCommitment(params: {
  hederaTokenId: string;
  priceHbar: number;
  amount: number;
  takerAccountId: string;
}): Promise<{ revealSaltHex: string; commitmentHex: string }> {
  const salt = crypto.getRandomValues(new Uint8Array(32));
  const revealSaltHex = bytesToHex(salt);
  const canonical = JSON.stringify({
    hederaTokenId: params.hederaTokenId,
    priceHbar: params.priceHbar,
    amount: params.amount,
    takerAccountId: params.takerAccountId,
    revealSaltHex,
  });
  const digest = await crypto.subtle.digest('SHA-256', textEncoder.encode(canonical));
  return {
    revealSaltHex,
    commitmentHex: bytesToHex(new Uint8Array(digest)),
  };
}

/**
 * Strictly validates external user-supplied URLs to block javascript:, data:, or vbscript: XSS schemes.
 */
export function sanitizeExternalUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:') {
      return parsed.toString();
    }
    if (
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
    ) {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}
