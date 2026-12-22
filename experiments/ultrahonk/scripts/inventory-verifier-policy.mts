import { createHash } from 'node:crypto';

// These pins identify this fixed research circuit and its pinned-in-repository
// verification key. A fixture's own metadata is not a trust anchor.
export const INVENTORY_RESEARCH_PINS = {
  'indivisible-star-v1': {
    source: '450b8d5371820c8fa4fef0a79925a7fd2dd21d171bcc05bffc55f4520f313050',
    verificationKey: '720b18854e31575307f1fba1bbcc3222f532f9550f9d4f6a9293eb301a5bbe6a',
  },
  'partial-star-v1': {
    source: '08f54acbc5fc4d65189b3d58b3dc9679fbd8cb7e771c0d86086ec1f95a68616e',
    verificationKey: 'b5f72275762765b72b12248c4fd798c15de214b7ce3ceda22e73bcd47922c4af',
  },
  'partial-star-policy-v2': {
    source: '5e4020903785c5420feb87ff129670213ef21bd56c47712944eb960a78c923e9',
    verificationKey: '6d7196c3c6eace12192c56e77a23ac504c6d293ef09ac93a380a6d55d4cf1e7e',
  },
  'partial-cycle-v1': {
    source: 'f32df1b81db2d950a19a0e109142432c6166c6abd589f6698700ed0194f122aa',
    verificationKey: '9cda3a7029acda46268189b62e1d96bea1cfe5f67273f976430e3816bf5d4d52',
  },
  'partial-cycle-unique-v2': {
    source: '603abf28171d078529d43515a87cb044e94c66177e9f8456c0e050918752228e',
    verificationKey: '01fd816125f51921b8f4e7bfdeb2eacb96041d1cc102584ee4c59025f141500d',
  },
  'partial-cycle-four-unique-v1': {
    source: '4cafd85efcacd2c34c45d9e385014595048d742e1af898a19c07fdd2eaf98070',
    verificationKey: 'c1deda4a7e695b28e08eb08f50759ee2e3a5faede92bf6395613f2aa6a5ac768',
  },
  'partial-cycle-dynamic-count-v1': {
    source: 'e59f93bf85c1a02550156b036bb386fc0aa7bc90a66396aff6af1c834ae5b3b1',
    verificationKey: 'bbfb2c6d3a343fd60b4e741dcb8075d8ebbb801b0ad0281e19acc526c87016d7',
  },
  'partial-cycle-private-ids-v1': {
    source: '42796a62790a2e3f622a1b7ad3ecf04c8570b6db40fa54faf89af89ab5517ec6',
    verificationKey: 'db57aade375aa9f6c390501f67613efe0da532c9dbfb30f76599836067e8eddc',
  },
  'partial-cycle-private-records-v1': {
    source: '518d90cec58554a4387d98cc81f35717e9feb1ff21a4d7691506badf2a7b82f6',
    verificationKey: 'aaace65d479437deccd6dc2c3f439c768a469ad94d7a8617c806a174a42ef5fd',
  },
  'partial-cycle-opening-root-v1': {
    source: '73d492a61d824b29cb5449bd5e7c5d99b2248f48da75a12a835aef8d22f85131',
    verificationKey: 'ac08df7a8bea8536566aab19ed570eccd3c4309cfde47c6a49c8418627dcbb5c',
  },
  'partial-cycle-opening-root-count2-v1': {
    source: 'f3072b218ebd8eac80ec9655d31eea3b298fa4de9560e8e4b30b0401b12b83aa',
    verificationKey: '0183a1a10e4453b7f29b8b3b35e187edce326a0bbd7941b72b56353e110c8c43',
  },
  'partial-cycle-opening-root-dynamic-count-v1': {
    source: 'd009fc5e21fbb89d37bc3a9b2aa5cd741803ab6a38ce3bcf827d20329e1e146d',
    verificationKey: 'ebb0d21f58301d6d7785a2c03e65f894ea98e5d8868c842100895fb91763616e',
  },
  'partial-cycle-opening-root-indivisible-dynamic-count-v1': {
    source: '1ee9551888904b61ecff1c78e0184885f9141059d7b40fd2f680498410591218',
    verificationKey: '45e5cd650f25466a3f12872f220f916d19b8d6c10caf59e113f2bdfef89c8c2a',
  },
  'partial-cycle-opening-root-mixed-dynamic-count-v1': {
    source: 'd531d31ce162f86c891b7fa2057245e8a6bf1be9d351f805e68732ec49a14a88',
    verificationKey: 'f1f056763a2e032197cc4e00218b79391b0a77c4706a35fc7c09ce8263a930a0',
  },
  'partial-cycle-opening-root-mixed-testnet-context-v1': {
    source: 'a17dfad1f598b344cbd6a9457c2a316fe9768389f01365ed554abadf9b0b5951',
    verificationKey: '32c998c002e65d9c68f488c4ef7619b350209b296427c1fe5de438da936acc47',
  },
  'partial-cycle-opening-root-accepted-subset-v1': {
    source: 'b708818893d1921564cbbad6960784624438d6577c1fa9866128a957b537a77a',
    verificationKey: '1d9686f2c6ffc4b605f34b6c2f06879e022c4847268ce7e68c6fc37b2186034d',
  },
  'partial-cycle-opening-root-dynamic-subset-v1': {
    source: 'f44f2a1122092ab6bfaa8bb73e0c876bcbe51a8552c7eb6779107c72608fd278',
    verificationKey: '765a721639f82bc35d2d2296d820555a0a29f06cbaa17e4024d2a2c25443718c',
  },
  'partial-cycle-opening-root-dynamic-subset-rootpack-v1': {
    source: 'f03a07a75d9c7ee95db7ba092483ddb6e5dc227c0132b38a6fbb0144ac53c1eb',
    verificationKey: 'd3f20ba455dc8e576953b0a3f077c4167812071cb3f4b740787ea5547d37416c',
  },
  'partial-cycle-opening-root-dynamic-subset-rootpack-tie-v1': {
    source: '480dce130add265964abc12985f1f55197cf600ac98ff6c95c76c382e8002158',
    verificationKey: '2ddc2a182686cecfa2c51f878939a04478896aed6b77f9ad13df42c3a8f72d23',
  },
  'partial-cycle-opening-root-dynamic-subset-rootpack-dual-v1': {
    source: 'bdbdf3cb6b36c5f08ff44700155457b19492b116049ee3cba2bb8a7e38727835',
    verificationKey: '47165d8c6ed9cc3b5978f04e9de8f9a066ba9e2a3d087c8ebffb091137465dc0',
  },
} as const;

const sha256 = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');

export interface InventoryResearchPublicStatement {
  policyRoot: string;
  inventoryRoot: string;
  acceptedRoot: string;
  openingAttestationRoot?: string;
  transferHigh: number;
  transferLow: number;
}

/** Encode the exact fixed-circuit field order from caller-validated public data. */
export function encodeInventoryResearchPublicStatement(statement: InventoryResearchPublicStatement): string[] {
  const fields: string[] = [];
  const roots = [statement.policyRoot, statement.inventoryRoot, statement.acceptedRoot,
    ...(statement.openingAttestationRoot === undefined ? [] : [statement.openingAttestationRoot])];
  for (const root of roots) {
    if (typeof root !== 'string' || !/^[0-9a-f]{64}$/.test(root)) throw new TypeError('Public roots must be 32 lowercase hexadecimal bytes');
    for (const byte of Buffer.from(root, 'hex')) fields.push(`0x${byte.toString(16).padStart(64, '0')}`);
  }
  for (const transfer of [statement.transferHigh, statement.transferLow]) {
    if (!Number.isSafeInteger(transfer) || transfer < 0 || transfer > 0xffff) throw new TypeError('Public transfers must be u16 integers');
    fields.push(`0x${transfer.toString(16).padStart(64, '0')}`);
  }
  return fields;
}

/** Encode four 32-byte roots as eight injective zero-extended u128 limbs plus two u16 transfers. */
export function encodePackedInventoryResearchPublicStatement(statement: InventoryResearchPublicStatement): string[] {
  const fields: string[] = [];
  const roots = [statement.policyRoot, statement.inventoryRoot, statement.acceptedRoot,
    ...(statement.openingAttestationRoot === undefined ? [] : [statement.openingAttestationRoot])];
  if (roots.length !== 4) throw new TypeError('Packed inventory research statements require four 32-byte roots');
  for (const root of roots) {
    if (typeof root !== 'string' || !/^[0-9a-f]{64}$/.test(root)) throw new TypeError('Public roots must be 32 lowercase hexadecimal bytes');
    fields.push(`0x${root.slice(0, 32).padStart(64, '0')}`, `0x${root.slice(32).padStart(64, '0')}`);
  }
  for (const transfer of [statement.transferHigh, statement.transferLow]) {
    if (!Number.isSafeInteger(transfer) || transfer < 0 || transfer > 0xffff) throw new TypeError('Public transfers must be u16 integers');
    fields.push(`0x${transfer.toString(16).padStart(64, '0')}`);
  }
  return fields;
}

/** Only identifies this local research fixture; it authenticates no chain state. */
export function requirePinnedInventoryResearchCircuit(source: Uint8Array, verificationKey: Uint8Array, metadata: unknown): void {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) throw new TypeError('Fixture metadata must be an object');
  const result = metadata as Record<string, unknown>;
  // Older committed fixtures predate the relation field and are the original
  // indivisible-star circuit. New artifacts must name one of the pinned modes.
  const relation = result.relation === undefined ? 'indivisible-star-v1' : result.relation;
  if (relation !== 'indivisible-star-v1' && relation !== 'partial-star-v1' && relation !== 'partial-star-policy-v2' && relation !== 'partial-cycle-v1' && relation !== 'partial-cycle-unique-v2' && relation !== 'partial-cycle-four-unique-v1' && relation !== 'partial-cycle-dynamic-count-v1' && relation !== 'partial-cycle-private-ids-v1' && relation !== 'partial-cycle-private-records-v1' && relation !== 'partial-cycle-opening-root-v1' && relation !== 'partial-cycle-opening-root-count2-v1' && relation !== 'partial-cycle-opening-root-dynamic-count-v1' && relation !== 'partial-cycle-opening-root-indivisible-dynamic-count-v1' && relation !== 'partial-cycle-opening-root-mixed-dynamic-count-v1' && relation !== 'partial-cycle-opening-root-mixed-testnet-context-v1' && relation !== 'partial-cycle-opening-root-accepted-subset-v1' && relation !== 'partial-cycle-opening-root-dynamic-subset-v1' && relation !== 'partial-cycle-opening-root-dynamic-subset-rootpack-v1' && relation !== 'partial-cycle-opening-root-dynamic-subset-rootpack-tie-v1' && relation !== 'partial-cycle-opening-root-dynamic-subset-rootpack-dual-v1') {
    throw new Error('Fixture names an unsupported inventory research relation');
  }
  const pins = INVENTORY_RESEARCH_PINS[relation];
  if (sha256(source) !== pins.source || result.source_sha256 !== pins.source) {
    throw new Error('Fixture is not for the pinned inventory research circuit');
  }
  if (sha256(verificationKey) !== pins.verificationKey || result.verification_key_sha256 !== pins.verificationKey) {
    throw new Error('Fixture does not use the pinned inventory research verification key');
  }
}

/** Compare all roots and transfers against an independently supplied expectation.
 * The caller is responsible for obtaining that expectation from trusted state.
 */
export function requireExpectedInventoryPublicInputs(actual: unknown, expected: unknown): void {
  if (!Array.isArray(actual) || !Array.isArray(expected) || ![10, 98, 130].includes(expected.length) || actual.length !== expected.length) {
    throw new TypeError('Public statements must contain 10 packed-root fields, 98 byte-root fields, or 130 byte-root fields with an opening-attestation root');
  }
  const rootByteCount = expected.length === 10 ? 0 : expected.length - 2;
  for (let i = 0; i < expected.length; i++) {
    for (const value of [actual[i], expected[i]]) {
      const bound = expected.length === 10 ? (i < 8 ? (1n << 128n) - 1n : 65535n) : (i < rootByteCount ? 255n : 65535n);
      if (typeof value !== 'string' || !/^0x[0-9a-f]{64}$/.test(value)
        || BigInt(value) > bound) {
        throw new TypeError(`Public statement field ${i} is not a canonical bounded integer`);
      }
    }
    if (actual[i] !== expected[i]) throw new Error(`Public statement field ${i} differs from the supplied expectation`);
  }
}
