export const REFERENCE_SOLVER_VERSION: string;

export interface ResearchRound {
  schemaVersion: 1;
  roundId: string;
  network: string;
  assetId: string;
  periodDischargeBudget: string;
  participants: Array<{
    id: string;
    balance: string;
    protectedReserve: string;
    spendCap: string;
    periodBudgetRemaining: string;
    minimumReceipt: string;
    allowZeroReceipt: boolean;
  }>;
  obligations: Array<{
    id: string;
    debtor: string;
    creditor: string;
    remaining: string;
    step: string;
    priority: string;
    accepted: boolean;
    authorized: boolean;
    live: boolean;
    network: string;
    assetId: string;
  }>;
}

export interface ResearchResult {
  schemaVersion: 1;
  roundId: string;
  status: "OPTIMAL" | "INFEASIBLE";
  inputDigest: string;
  selectedDischarges: Array<{ obligationId: string; discharged: string; residualLiability: string }>;
  participantSettlement: Array<{ participantId: string; grossIncoming: string; grossOutgoing: string; netDebit: string; endingBalance: string }>;
  objective: { priorityTotals: Array<{ priority: string; discharged: string }>; totalDischarged: string } | null;
  certificate: { algorithm: string; complete: boolean; searchSpace: string; evaluatedAssignments: string; feasibleAssignments: string };
}

export function solveClearingRound(input: ResearchRound, options?: { maxSearchSpace?: bigint | number }): ResearchResult;
export function verifyClearingRoundCertificate(input: ResearchRound, result: ResearchResult, options?: { maxSearchSpace?: bigint | number }): { verified: boolean; status: ResearchResult["status"]; errors: string[]; inputDigest: string };
