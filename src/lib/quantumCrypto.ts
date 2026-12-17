/**
 * Post-Quantum Winternitz One-Time Signature (WOTS+, w = 16, 67 SHA-256 chains)
 * + Indexed Merkle Tree implementation matching contracts/QuantumVaultAuth.sol byte-for-byte.
 *
 * Security basis: Pure SHA-256 collision & second-preimage resistance (zero elliptic curves).
 * Resistant to Shor's algorithm; 256-bit hash digest retains 128-bit security against Grover's algorithm.
 */

const WOTS_MAX_STEP = 15;
const WOTS_TOTAL_LEN = 67;
const PQ_DOMAIN_TAG = new Uint8Array([0x50, 0x51, 0x56, 0x31]); // "PQV1"
const textEncoder = new TextEncoder();

export interface QuantumLeafKeypair {
  leafIndex: number;
  secretChains: Uint8Array[]; // 67 x 32-byte secret starting values (kept in memory only)
  publicLeafHex: string; // 32-byte SHA-256 of concatenated 67 public endpoints
}

export interface QuantumMerkleVault {
  createdAtIso: string;
  depth: number;
  totalLeaves: number;
  merkleRootHex: string;
  leaves: QuantumLeafKeypair[];
  treeLayers: Uint8Array[][]; // layer[0] = leaf hashes, layer[depth][0] = root
  spentLeafIndices: number[];
}

export interface QuantumSignatureBundle {
  leafIndex: number;
  digestHex: string;
  wotsSignatureHex: string[]; // 67 x bytes32
  merkleProofHex: string[];   // depth x bytes32
  merkleRootHex: string;
}

function bytesToHex(bytes: Uint8Array): string {
  return (
    '0x' +
    Array.from(bytes)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')
  );
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.startsWith('0x') ? hex.slice(2) : hex;
  if (clean.length % 2 !== 0) {
    throw new Error('Invalid hex string length.');
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

async function sha256(data: Uint8Array): Promise<Uint8Array> {
  const buf = await crypto.subtle.digest('SHA-256', data as unknown as BufferSource);
  return new Uint8Array(buf);
}

async function chainStep(
  leafIndex: number,
  chainIdx: number,
  stepIdx: number,
  current: Uint8Array
): Promise<Uint8Array> {
  const buf = new Uint8Array(42);
  buf.set(PQ_DOMAIN_TAG, 0);
  // uint32 big-endian leafIndex
  buf[4] = (leafIndex >>> 24) & 0xff;
  buf[5] = (leafIndex >>> 16) & 0xff;
  buf[6] = (leafIndex >>> 8) & 0xff;
  buf[7] = leafIndex & 0xff;
  buf[8] = chainIdx & 0xff;
  buf[9] = stepIdx & 0xff;
  buf.set(current, 10);
  return sha256(buf);
}

function digestToNibblesWithChecksum(digest: Uint8Array): number[] {
  if (digest.length !== 32) {
    throw new Error('Digest must be exactly 32 bytes.');
  }
  const nibbles: number[] = [];
  let csum = 0;
  for (let b = 0; b < 32; b++) {
    const hi = (digest[b] >> 4) & 0x0f;
    const lo = digest[b] & 0x0f;
    nibbles.push(hi, lo);
    csum += (WOTS_MAX_STEP - hi) + (WOTS_MAX_STEP - lo);
  }
  nibbles.push((csum >> 8) & 0x0f, (csum >> 4) & 0x0f, csum & 0x0f);
  return nibbles;
}

async function hashPair(left: Uint8Array, right: Uint8Array): Promise<Uint8Array> {
  const combined = new Uint8Array(64);
  combined.set(left, 0);
  combined.set(right, 32);
  return sha256(combined);
}

/**
 * Generates an indexed Merkle Tree of WOTS+ post-quantum one-time keypairs.
 * Default depth = 3 => 8 one-time quantum signatures per vault (depth 4 => 16).
 */
export async function generateQuantumMerkleVault(depth = 3): Promise<QuantumMerkleVault> {
  const safeDepth = Math.max(1, Math.min(5, Math.trunc(depth)));
  const totalLeaves = 1 << safeDepth;
  const leaves: QuantumLeafKeypair[] = [];
  const leafHashes: Uint8Array[] = [];

  for (let leafIdx = 0; leafIdx < totalLeaves; leafIdx++) {
    const secretChains: Uint8Array[] = [];
    const packedPks = new Uint8Array(WOTS_TOTAL_LEN * 32);

    for (let chainIdx = 0; chainIdx < WOTS_TOTAL_LEN; chainIdx++) {
      const sk = crypto.getRandomValues(new Uint8Array(32));
      secretChains.push(sk);

      let cur: Uint8Array = sk;
      for (let step = 0; step < WOTS_MAX_STEP; step++) {
        cur = await chainStep(leafIdx, chainIdx, step, cur);
      }
      packedPks.set(cur, chainIdx * 32);
    }

    const leafHash = await sha256(packedPks);
    leaves.push({
      leafIndex: leafIdx,
      secretChains,
      publicLeafHex: bytesToHex(leafHash),
    });
    leafHashes.push(leafHash);
  }

  const treeLayers: Uint8Array[][] = [leafHashes];
  let currentLayer = leafHashes;
  for (let lvl = 0; lvl < safeDepth; lvl++) {
    const nextLayer: Uint8Array[] = [];
    for (let i = 0; i < currentLayer.length; i += 2) {
      nextLayer.push(await hashPair(currentLayer[i], currentLayer[i + 1]));
    }
    treeLayers.push(nextLayer);
    currentLayer = nextLayer;
  }

  return {
    createdAtIso: new Date().toISOString(),
    depth: safeDepth,
    totalLeaves,
    merkleRootHex: bytesToHex(currentLayer[0]),
    leaves,
    treeLayers,
    spentLeafIndices: [],
  };
}

/**
 * Computes canonical 32-byte SHA-256 digest of a HashDelta order payload for WOTS+ signing.
 */
export async function computeOrderQuantumDigest(orderPayload: {
  hederaTokenId: string;
  side: 'buy' | 'sell';
  priceHbar: number;
  amount: number;
  makerAccountId: string;
  nonce: number;
}): Promise<string> {
  const canonical = JSON.stringify({
    domain: 'HASHDELTA_PQ_ORDER_V1',
    hederaTokenId: orderPayload.hederaTokenId,
    side: orderPayload.side,
    priceHbar: orderPayload.priceHbar,
    amount: orderPayload.amount,
    makerAccountId: orderPayload.makerAccountId,
    nonce: orderPayload.nonce,
  });
  const digest = await sha256(textEncoder.encode(canonical));
  return bytesToHex(digest);
}

/**
 * Signs a 32-byte digest with the next unspent WOTS+ leaf and burns that leaf index
 * inside the vault to prevent catastrophic one-time signature reuse.
 */
export async function signWithQuantumVault(
  vault: QuantumMerkleVault,
  digestHex: string
): Promise<{ bundle: QuantumSignatureBundle; updatedVault: QuantumMerkleVault }> {
  const nextLeaf = vault.leaves.find(
    (l) => !vault.spentLeafIndices.includes(l.leafIndex)
  );
  if (!nextLeaf) {
    throw new Error('All WOTS+ leaves in this Quantum Vault are spent. Generate or rotate to a new Merkle root.');
  }

  const digestBytes = hexToBytes(digestHex);
  const nibbles = digestToNibblesWithChecksum(digestBytes);
  const sigHex: string[] = [];

  for (let i = 0; i < WOTS_TOTAL_LEN; i++) {
    let cur = nextLeaf.secretChains[i];
    const targetSteps = nibbles[i];
    for (let step = 0; step < targetSteps; step++) {
      cur = await chainStep(nextLeaf.leafIndex, i, step, cur);
    }
    sigHex.push(bytesToHex(cur));
  }

  // Build Merkle proof from treeLayers
  const proofHex: string[] = [];
  let idx = nextLeaf.leafIndex;
  for (let lvl = 0; lvl < vault.depth; lvl++) {
    const siblingIdx = idx ^ 1;
    proofHex.push(bytesToHex(vault.treeLayers[lvl][siblingIdx]));
    idx >>= 1;
  }

  const updatedVault: QuantumMerkleVault = {
    ...vault,
    spentLeafIndices: [...vault.spentLeafIndices, nextLeaf.leafIndex],
  };

  return {
    bundle: {
      leafIndex: nextLeaf.leafIndex,
      digestHex,
      wotsSignatureHex: sigHex,
      merkleProofHex: proofHex,
      merkleRootHex: vault.merkleRootHex,
    },
    updatedVault,
  };
}

/**
 * Independently verifies a WOTS+ SHA-256 signature & Merkle proof against the vault root
 * using the exact same algorithm as QuantumVaultAuth.sol.
 */
export async function verifyQuantumSignature(
  bundle: QuantumSignatureBundle
): Promise<boolean> {
  try {
    if (bundle.wotsSignatureHex.length !== WOTS_TOTAL_LEN) return false;
    const digestBytes = hexToBytes(bundle.digestHex);
    const nibbles = digestToNibblesWithChecksum(digestBytes);
    const packedPks = new Uint8Array(WOTS_TOTAL_LEN * 32);

    for (let i = 0; i < WOTS_TOTAL_LEN; i++) {
      let cur = hexToBytes(bundle.wotsSignatureHex[i]);
      const startStep = nibbles[i];
      for (let step = startStep; step < WOTS_MAX_STEP; step++) {
        cur = await chainStep(bundle.leafIndex, i, step, cur);
      }
      packedPks.set(cur, i * 32);
    }

    let computed = await sha256(packedPks);
    let idx = bundle.leafIndex;
    for (const siblingHex of bundle.merkleProofHex) {
      const sibling = hexToBytes(siblingHex);
      if ((idx & 1) === 0) {
        computed = await hashPair(computed, sibling);
      } else {
        computed = await hashPair(sibling, computed);
      }
      idx >>= 1;
    }

    return bytesToHex(computed).toLowerCase() === bundle.merkleRootHex.toLowerCase();
  } catch {
    return false;
  }
}
