export interface DivisibleObligation {
  from: number;
  to: number;
  capacity: bigint;
  weight: bigint;
}

export interface FlowPolicy {
  balance: bigint;
  reserve: bigint;
  spendCap: bigint;
  minReceipt: bigint;
}

export interface FlowProblem {
  participants: number;
  obligations: DivisibleObligation[];
  policies: FlowPolicy[];
  periodBudget: bigint | null;
}

export interface FlowCertificate {
  flow: bigint[];
  potential: bigint[];
  augmentations: number;
}

export interface FlowObjective {
  ok: true;
  cost: bigint;
  weightedDischarge: bigint;
  totalDischarge: bigint;
  cashMovement: bigint;
  discharge: bigint[];
}

export function solveWithCertificate(problem: FlowProblem): {
  feasible: false;
  certificate: null;
} | {
  feasible: true;
  certificate: FlowCertificate;
  objective: FlowObjective;
};

export function verifyCertificate(
  problem: FlowProblem,
  certificate: FlowCertificate,
): { ok: boolean; reason?: string; cost?: bigint; weightedDischarge?: bigint; totalDischarge?: bigint; cashMovement?: bigint; discharge?: bigint[] };

export function enumerateDirect(problem: FlowProblem): {
  weightedDischarge: bigint;
  totalDischarge: bigint;
  cashMovement: bigint;
  discharge: bigint[];
} | null;
