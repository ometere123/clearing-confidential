export const FIELD: bigint; export const MAX_AMOUNT: bigint; export const NET_OFFSET: bigint; export const MAX_BALANCE: bigint; export const CLEARING_WEIGHT: bigint;
export const PUBLIC_INPUT_COUNT: 16; export const DEBT_ENVELOPE_BYTES: 125; export const POLICY_ENVELOPE_BYTES: 221;
type Bytes = Uint8Array<ArrayBuffer>;
export interface Policy { balance: bigint; reserve: bigint; spendCap: bigint; minReceipt: bigint }
export interface Opening { amount: bigint; salt: bigint }
export interface PolicyOpening { policy: Policy; salt: bigint }
export interface Plan { cleared: bigint[]; nets: bigint[]; residual: bigint[]; totalOwed: bigint; totalCleared: bigint }
export interface Transfer { from: number; to: number; amount: bigint }
export interface EncryptionKey { secret: Bytes; public: Bytes }
export interface EnvelopeContext { roundId: Uint8Array; purpose: string; index: number; sender: string; recipient: string }
export interface Statement { plan: Plan; residuals: Opening[]; publicInputs: bigint[]; input: Record<string, string | string[]> }
export function concat(...parts: Uint8Array[]): Bytes;
export function toHex(bytes: Uint8Array): string;
export function fromHex(hex: string): Bytes;
export function bytesToBigint(bytes: Uint8Array): bigint;
export function fieldToBytes(value: bigint): Bytes;
export function bytesToField(bytes: Uint8Array): bigint;
export function randomField(): bigint;
export function addressXdr(address: string): Bytes;
export function hashToField(...parts: Uint8Array[]): bigint;
export function networkId(passphrase: string): Bytes;
export function domainTag(x: { passphrase: string; gate: string; verifier: string; inventory: string; token: string; roundId: Uint8Array; expiresLedger: number; parties: string[] }): bigint;
export function recordId(x: { passphrase: string; inventory: string; roundId: Uint8Array; slot: number; version: number; debtor: string; creditor: string }): bigint;
export function debtCommitment(x: { domain: bigint; record: bigint; slot: number } & Opening): bigint;
export function residualCommitment(x: { domain: bigint; record: bigint; slot: number } & Opening): bigint;
export function checkPolicy(p: Policy): Policy;
export function policyCommitment(x: { domain: bigint; party: number } & PolicyOpening): bigint;
export class InfeasibleError extends Error {}
export function debitCapacity(policy: Policy): bigint;
export function solveRound(owed: bigint[], policies: Policy[]): Plan;
export function potentials(owed: bigint[], policies: Policy[], cleared: bigint[]): bigint[];
export function encodeNet(net: bigint): bigint;
export function deriveTransfers(nets: bigint[]): Transfer[];
export function buildStatement(x: { domain: bigint; records: bigint[]; debts: Opening[]; policies: PolicyOpening[]; residualSalts?: bigint[] }): Statement;
export function encodeProof(proof: any): { a: Bytes; b: Bytes; c: Bytes };
export function createEncryptionKey(): EncryptionKey;
export function sealValues(values: bigint[], recipientKey: Uint8Array, context: EnvelopeContext): Promise<Bytes>;
export function openValues(envelope: Uint8Array, recipient: EncryptionKey, context: EnvelopeContext): Promise<bigint[]>;
export function policyValues(x: PolicyOpening): bigint[];
export function policyFromValues(values: bigint[]): PolicyOpening;
