export interface ObligationCommitment {
  version: 1;
  algorithm: 'sha-256-random-salt';
  context: string;
  digest: string;
  /** Sensitive opening material. Never publish with the commitment. */
  salt: string;
}

export interface ParticipantSigningKeyPair {
  /** Raw 32-byte Ed25519 public key, base64url encoded. */
  publicKey: string;
  /** Raw 32-byte Ed25519 private seed, base64url encoded. Treat as a secret. */
  privateSeed: string;
}

export interface RoundBinding {
  networkPassphrase: string;
  contractId: string;
  assetId: string;
  /** 32-byte random round identifier, lowercase hexadecimal. */
  roundId: string;
  roundEpoch: string;
  obligationVersion: number;
  policyVersion: number;
  validUntilLedger: number;
}

export interface AcceptanceStatement extends RoundBinding {
  version: 1;
  commitment: Omit<ObligationCommitment, 'salt'>;
  participantKey: string;
  counterpartyKey: string;
  role: 'debtor' | 'creditor';
}

export interface SignedAcceptance {
  statement: AcceptanceStatement;
  signature: string;
}

export interface AcceptedSetInventoryStatement extends RoundBinding {
  version: 1;
  participantKey: string;
  count: number;
  root: string;
  obligationCommitmentDigests: string[];
}

export interface SignedAcceptedSetInventory {
  statement: AcceptedSetInventoryStatement;
  signature: string;
}

export interface RecipientKeyPair {
  publicKeyPem: string;
  privateKeyPem: string;
}

export interface RecipientEnvelope {
  version: 1;
  algorithm: 'x25519-hkdf-sha256-aes-256-gcm';
  context: string;
  ephemeralPublicKey: string;
  salt: string;
  nonce: string;
  ciphertext: string;
  tag: string;
}

export interface AuthenticatedRecipientEnvelope {
  version: 1;
  senderPublicKey: string;
  /** SHA-256 domain-separated fingerprint of the intended raw X25519 recipient key. */
  recipientKeyFingerprint: string;
  envelope: RecipientEnvelope;
  signature: string;
}

export interface SignedRecipientKeyBinding {
  statement: RoundBinding & {
    version: 1;
    participantKey: string;
    encryptionKeyFingerprint: string;
  };
  signature: string;
}

/** Recipient-signed evidence that a specific envelope opened against a commitment. */
export interface SignedRecipientOpeningAttestation {
  statement: RoundBinding & {
    version: 2;
    participantKey: string;
    obligationId: string;
    inventoryRecordVersion: number;
    commitmentDigest: string;
    ciphertextHash: string;
    recipientKeyFingerprint: string;
  };
  signature: string;
}

export interface DisclosureStatement extends RoundBinding {
  version: 1;
  commitmentDigest: string;
  commitmentContext: string;
  recipientKey: string;
  recipientKeyFingerprint: string;
  purpose: string;
  disclosureId: string;
}

export interface SignedDisclosureConsent {
  statement: DisclosureStatement;
  ownerKey: string;
  signature: string;
}

export interface SelectiveDisclosurePacket {
  version: 1;
  statement: DisclosureStatement;
  consents: SignedDisclosureConsent[];
  recipientPublicKey: string;
  recipientKeyBinding: SignedRecipientKeyBinding;
  envelope: AuthenticatedRecipientEnvelope;
}

export declare function hashCanonicalJson(value: unknown): string;
export declare function fingerprintRecipientEncryptionKey(publicKeyPem: string): string;
export declare function signRecipientKeyBinding(input: {
  binding: RoundBinding;
  participantKey: string;
  encryptionPublicKey: string;
  privateSeed: string;
}): SignedRecipientKeyBinding;
export declare function verifyRecipientKeyBinding(input: {
  signedBinding: SignedRecipientKeyBinding;
  encryptionPublicKey: string;
  currentLedger: number;
}): boolean;
export declare function signRecipientOpeningAttestation(input: {
  binding: RoundBinding;
  participantKey: string;
  encryptionPublicKey: string;
  privateSeed: string;
  envelope: AuthenticatedRecipientEnvelope;
  expectedSenderPublicKey: string;
  obligationId: string;
  /** Exact mutable inventory-record version read from the accepted chain record. */
  inventoryRecordVersion: number;
  commitmentDigest: string;
  ciphertextHash: string;
  recipientPrivateKey: string;
  /** When supplied by an authenticated chain record, require these exact endpoint addresses in the opening. */
  expectedDebtorAddress?: string;
  expectedCreditorAddress?: string;
}): SignedRecipientOpeningAttestation;
export declare function verifyRecipientOpeningAttestation(input: {
  signedAttestation: SignedRecipientOpeningAttestation;
  participantKey: string;
  encryptionPublicKey: string;
  currentLedger: number;
}): boolean;

export declare function createObligationCommitment(value: unknown, context: string): ObligationCommitment;
export declare function verifyObligationCommitment(commitment: ObligationCommitment, value: unknown, context?: string): boolean;
export declare function createRecipientKeyPair(): RecipientKeyPair;
export declare function sealForRecipient(value: unknown, recipientPublicKey: string, context: string): RecipientEnvelope;
export declare function openForRecipient<T = unknown>(envelope: RecipientEnvelope, recipientPrivateKey: string, expectedContext: string): T;
export declare function sealAuthenticatedForRecipient(input: {
  value: unknown;
  recipientPublicKey: string;
  context: string;
  senderPrivateSeed: string;
}): AuthenticatedRecipientEnvelope;
export declare function openAuthenticatedForRecipient<T = unknown>(envelope: AuthenticatedRecipientEnvelope, recipientPrivateKey: string, expectedSenderPublicKey: string, expectedContext: string): T;
export declare function verifyAuthenticatedRecipientEnvelope(envelope: AuthenticatedRecipientEnvelope, expectedSenderPublicKey: string, expectedContext: string): boolean;
export declare function sealCommittedObligationForRecipient(input: {
  value: unknown; recipientPublicKey: string; context: string; senderPrivateSeed: string;
}): { commitment: Omit<ObligationCommitment, 'salt'>; envelope: AuthenticatedRecipientEnvelope; ciphertextHash: string };
export declare function openCommittedObligationForRecipient<T = unknown>(input: {
  envelope: AuthenticatedRecipientEnvelope; recipientPrivateKey: string; expectedSenderPublicKey: string;
  expectedContext: string; expectedCommitmentDigest: string; expectedCiphertextHash: string;
}): { value: T; commitment: ObligationCommitment };
export declare function createParticipantSigningKeyPair(): ParticipantSigningKeyPair;
export declare function signDisclosureConsent(input: {
  statement: DisclosureStatement; ownerKey: string; privateSeed: string;
}): SignedDisclosureConsent;
export declare function verifyDisclosureConsents(input: {
  statement: DisclosureStatement; consents: SignedDisclosureConsent[]; requiredOwners: string[]; currentLedger: number;
}): boolean;
export declare function sealSelectiveDisclosure(input: {
  statement: DisclosureStatement; consents: SignedDisclosureConsent[]; requiredOwners: string[]; currentLedger: number;
  recipientPublicKey: string; recipientKeyBinding: SignedRecipientKeyBinding; ownerPrivateSeed: string;
  value: unknown; commitment: ObligationCommitment;
}): SelectiveDisclosurePacket;
export declare function openSelectiveDisclosure<T = unknown>(input: {
  packet: SelectiveDisclosurePacket; expectedStatement: DisclosureStatement; requiredOwners: string[];
  currentLedger: number; recipientPrivateKey: string;
}): { value: T; commitment: ObligationCommitment };
export declare function signObligationAcceptance(input: {
  commitment: ObligationCommitment;
  binding: RoundBinding;
  participantKey: string;
  counterpartyKey: string;
  role: 'debtor' | 'creditor';
  privateSeed: string;
}): SignedAcceptance;
export declare function verifyBilateralAcceptance(input: {
  debtor: SignedAcceptance;
  creditor: SignedAcceptance;
  currentLedger: number;
}): boolean;
export declare function signAcceptedSetInventory(input: {
  binding: RoundBinding;
  participantKey: string;
  obligationCommitmentDigests: string[];
  privateSeed: string;
}): SignedAcceptedSetInventory;
export declare function verifyRoundInventory(input: {
  acceptances: Array<{ debtor: SignedAcceptance; creditor: SignedAcceptance }>;
  inventories: SignedAcceptedSetInventory[];
  participantKeys: string[];
  binding: RoundBinding;
  currentLedger: number;
}): boolean;
