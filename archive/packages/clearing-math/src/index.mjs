import { createHash } from 'node:crypto';
import { canonicalizeJson } from '../../privacy-core/src/commitment-format.mjs';

export const REFERENCE_SOLVER_VERSION = 'bounded-integer-enumeration/v1';
const DEFAULT_MAX_SEARCH_SPACE = 1_000_000n;
const DECIMAL = /^(0|[1-9][0-9]*)$/;

function unsigned(value, field, { positive = false } = {}) {
  if (typeof value !== 'string' || !DECIMAL.test(value)) {
    throw new TypeError(`${field} must be a canonical non-negative decimal string`);
  }
  const parsed = BigInt(value);
  if (positive && parsed === 0n) throw new RangeError(`${field} must be positive`);
  return parsed;
}

function requiredText(value, field) {
  if (typeof value !== 'string' || value.trim() === '') throw new TypeError(`${field} must be a non-empty string`);
  return value;
}

function sortedUnique(items, field) {
  const ids = items.map((item) => requiredText(item.id, `${field}.id`));
  if (new Set(ids).size !== ids.length) throw new TypeError(`${field} ids must be unique`);
  return [...items].sort((left, right) => left.id < right.id ? -1 : left.id > right.id ? 1 : 0);
}

function normalizeRound(input) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) throw new TypeError('round must be an object');
  if (input.schemaVersion !== 1) throw new TypeError('schemaVersion must be 1');
  const roundId = requiredText(input.roundId, 'roundId');
  const network = requiredText(input.network, 'network');
  const assetId = requiredText(input.assetId, 'assetId');
  const periodDischargeBudget = unsigned(input.periodDischargeBudget, 'periodDischargeBudget');
  if (!Array.isArray(input.participants) || input.participants.length === 0) throw new TypeError('participants must be a non-empty array');
  if (!Array.isArray(input.obligations)) throw new TypeError('obligations must be an array');

  const participantInputs = sortedUnique(input.participants, 'participant');
  const participantIds = new Set(participantInputs.map(({ id }) => id));
  const participants = participantInputs.map((item) => {
    if (typeof item.allowZeroReceipt !== 'boolean') throw new TypeError(`participant ${item.id} allowZeroReceipt must be boolean`);
    return {
      id: item.id,
      balance: unsigned(item.balance, `participant ${item.id} balance`),
      protectedReserve: unsigned(item.protectedReserve, `participant ${item.id} protectedReserve`),
      spendCap: unsigned(item.spendCap, `participant ${item.id} spendCap`),
      periodBudgetRemaining: unsigned(item.periodBudgetRemaining, `participant ${item.id} periodBudgetRemaining`),
      minimumReceipt: unsigned(item.minimumReceipt, `participant ${item.id} minimumReceipt`),
      allowZeroReceipt: item.allowZeroReceipt,
    };
  });

  const obligationInputs = sortedUnique(input.obligations, 'obligation');
  const obligations = obligationInputs.map((item) => {
    if (!participantIds.has(item.debtor) || !participantIds.has(item.creditor)) {
      throw new TypeError(`obligation ${item.id} debtor and creditor must be participants`);
    }
    if (item.debtor === item.creditor) throw new TypeError(`obligation ${item.id} must connect two participants`);
    for (const attestation of ['accepted', 'authorized', 'live']) {
      if (item[attestation] !== true) throw new TypeError(`obligation ${item.id} must have ${attestation}=true in the supplied snapshot`);
    }
    if (item.network !== network || item.assetId !== assetId) {
      throw new TypeError(`obligation ${item.id} network and asset must match the round`);
    }
    const amount = unsigned(item.remaining, `obligation ${item.id} remaining`, { positive: true });
    const step = unsigned(item.step, `obligation ${item.id} step`, { positive: true });
    if (amount % step !== 0n) throw new RangeError(`obligation ${item.id} remaining must be divisible by step`);
    return {
      id: item.id,
      debtor: item.debtor,
      creditor: item.creditor,
      remaining: amount,
      step,
      priority: unsigned(item.priority, `obligation ${item.id} priority`),
      accepted: true,
      authorized: true,
      live: true,
      network: item.network,
      assetId: item.assetId,
    };
  });

  return { schemaVersion: 1, roundId, network, assetId, periodDischargeBudget, participants, obligations };
}

function publicRound(round) {
  return {
    schemaVersion: round.schemaVersion,
    roundId: round.roundId,
    network: round.network,
    assetId: round.assetId,
    periodDischargeBudget: round.periodDischargeBudget.toString(),
    participants: round.participants.map((item) => ({
      id: item.id,
      balance: item.balance.toString(),
      protectedReserve: item.protectedReserve.toString(),
      spendCap: item.spendCap.toString(),
      periodBudgetRemaining: item.periodBudgetRemaining.toString(),
      minimumReceipt: item.minimumReceipt.toString(),
      allowZeroReceipt: item.allowZeroReceipt,
    })),
    obligations: round.obligations.map((item) => ({
      id: item.id,
      debtor: item.debtor,
      creditor: item.creditor,
      remaining: item.remaining.toString(),
      step: item.step.toString(),
      priority: item.priority.toString(),
      accepted: item.accepted,
      authorized: item.authorized,
      live: item.live,
      network: item.network,
      assetId: item.assetId,
    })),
  };
}

function digestRound(round) {
  return createHash('sha256').update(canonicalizeJson(publicRound(round))).digest('hex');
}

function assess(round, amounts) {
  const participantIndex = new Map(round.participants.map((participant, index) => [participant.id, index]));
  const grossIncoming = round.participants.map(() => 0n);
  const grossOutgoing = round.participants.map(() => 0n);
  let totalDischarged = 0n;
  for (let index = 0; index < round.obligations.length; index += 1) {
    const amount = amounts[index];
    const obligation = round.obligations[index];
    grossOutgoing[participantIndex.get(obligation.debtor)] += amount;
    grossIncoming[participantIndex.get(obligation.creditor)] += amount;
    totalDischarged += amount;
  }
  if (totalDischarged > round.periodDischargeBudget) return null;

  const participantResults = [];
  for (let index = 0; index < round.participants.length; index += 1) {
    const participant = round.participants[index];
    const netDebit = grossOutgoing[index] - grossIncoming[index];
    const debit = netDebit > 0n ? netDebit : 0n;
    const endingBalance = participant.balance - netDebit;
    if (debit > participant.spendCap || debit > participant.periodBudgetRemaining) return null;
    if (endingBalance < participant.protectedReserve) return null;
    if (grossIncoming[index] === 0n && !participant.allowZeroReceipt) return null;
    if (grossIncoming[index] > 0n && grossIncoming[index] < participant.minimumReceipt) return null;
    participantResults.push({
      participantId: participant.id,
      grossIncoming: grossIncoming[index].toString(),
      grossOutgoing: grossOutgoing[index].toString(),
      netDebit: netDebit.toString(),
      endingBalance: endingBalance.toString(),
    });
  }

  const priorities = [...new Set(round.obligations.map((item) => item.priority.toString()))]
    .map(BigInt)
    .sort((left, right) => left > right ? -1 : left < right ? 1 : 0);
  const priorityTotals = priorities.map((priority) => ({
    priority: priority.toString(),
    discharged: round.obligations.reduce((sum, obligation, index) => obligation.priority === priority ? sum + amounts[index] : sum, 0n).toString(),
  }));
  return {
    totalDischarged,
    participantResults,
    objective: { priorityTotals, totalDischarged: totalDischarged.toString() },
  };
}

function better(candidate, incumbent, obligations) {
  if (incumbent === null) return true;
  const leftTiers = candidate.assessment.objective.priorityTotals;
  const rightTiers = incumbent.assessment.objective.priorityTotals;
  for (let index = 0; index < leftTiers.length; index += 1) {
    const left = BigInt(leftTiers[index].discharged);
    const right = BigInt(rightTiers[index].discharged);
    if (left !== right) return left > right;
  }
  if (candidate.assessment.totalDischarged !== incumbent.assessment.totalDischarged) {
    return candidate.assessment.totalDischarged > incumbent.assessment.totalDischarged;
  }
  // Final tie-break: sorted obligation IDs, then larger discharge first.
  for (let index = 0; index < obligations.length; index += 1) {
    if (candidate.amounts[index] !== incumbent.amounts[index]) return candidate.amounts[index] > incumbent.amounts[index];
  }
  return false;
}

function searchSpace(round) {
  return round.obligations.reduce((space, obligation) => space * (obligation.remaining / obligation.step + 1n), 1n);
}

export function solveClearingRound(input, { maxSearchSpace = DEFAULT_MAX_SEARCH_SPACE } = {}) {
  const round = normalizeRound(input);
  const limit = typeof maxSearchSpace === 'bigint' ? maxSearchSpace : BigInt(maxSearchSpace);
  if (limit < 1n) throw new RangeError('maxSearchSpace must be positive');
  const totalCandidates = searchSpace(round);
  if (totalCandidates > limit) {
    throw new RangeError(`Unsupported problem size: ${totalCandidates} candidates exceeds exhaustive limit ${limit}`);
  }

  const steps = round.obligations.map((item) => item.remaining / item.step);
  const amounts = round.obligations.map(() => 0n);
  let evaluated = 0n;
  let feasible = 0n;
  let best = null;
  function visit(index) {
    if (index === round.obligations.length) {
      evaluated += 1n;
      const assessment = assess(round, amounts);
      if (assessment !== null) {
        feasible += 1n;
        const candidate = { amounts: [...amounts], assessment };
        if (better(candidate, best, round.obligations)) best = candidate;
      }
      return;
    }
    for (let unit = steps[index]; unit >= 0n; unit -= 1n) {
      amounts[index] = unit * round.obligations[index].step;
      visit(index + 1);
    }
  }
  visit(0);

  const digest = digestRound(round);
  const status = best === null ? 'INFEASIBLE' : 'OPTIMAL';
  const result = {
    schemaVersion: 1,
    roundId: round.roundId,
    status,
    inputDigest: digest,
    selectedDischarges: best === null ? [] : round.obligations.map((obligation, index) => ({
      obligationId: obligation.id,
      discharged: best.amounts[index].toString(),
      residualLiability: (obligation.remaining - best.amounts[index]).toString(),
    })),
    participantSettlement: best?.assessment.participantResults ?? [],
    objective: best?.assessment.objective ?? null,
    certificate: {
      algorithm: REFERENCE_SOLVER_VERSION,
      complete: true,
      searchSpace: totalCandidates.toString(),
      evaluatedAssignments: evaluated.toString(),
      feasibleAssignments: feasible.toString(),
    },
  };
  return result;
}

export function verifyClearingRoundCertificate(input, suppliedResult, options = {}) {
  if (suppliedResult === null || typeof suppliedResult !== 'object' || Array.isArray(suppliedResult)) {
    throw new TypeError('supplied result must be an object');
  }
  const round = normalizeRound(input);
  const limit = typeof options.maxSearchSpace === 'bigint'
    ? options.maxSearchSpace
    : BigInt(options.maxSearchSpace ?? DEFAULT_MAX_SEARCH_SPACE);
  const completeSearchSpace = searchSpace(round);
  if (completeSearchSpace > limit) {
    throw new RangeError(`Unsupported problem size: ${completeSearchSpace} candidates exceeds exhaustive limit ${limit}`);
  }

  // The checker deliberately has its own feasibility and objective walk. It
  // shares input normalization and hashing, but does not call the solver's
  // assessment, comparison, or candidate-selection functions.
  const idToIndex = new Map(round.participants.map((participant, index) => [participant.id, index]));
  const tierOrder = [...new Set(round.obligations.map((item) => item.priority.toString()))]
    .map((value) => BigInt(value))
    .sort((left, right) => left > right ? -1 : left < right ? 1 : 0);
  const checkerSteps = round.obligations.map((item) => item.remaining / item.step);
  const checkerAmounts = round.obligations.map(() => 0n);
  let checkedAssignments = 0n;
  let checkerFeasible = 0n;
  let checkerBest = null;

  function inspectAssignment() {
    checkedAssignments += 1n;
    let total = 0n;
    const outgoing = round.participants.map(() => 0n);
    const incoming = round.participants.map(() => 0n);
    for (let i = 0; i < round.obligations.length; i += 1) {
      const edge = round.obligations[i];
      const discharged = checkerAmounts[i];
      total += discharged;
      outgoing[idToIndex.get(edge.debtor)] += discharged;
      incoming[idToIndex.get(edge.creditor)] += discharged;
    }
    if (total > round.periodDischargeBudget) return;

    const balances = [];
    let netSum = 0n;
    for (let i = 0; i < round.participants.length; i += 1) {
      const policy = round.participants[i];
      const netDebit = outgoing[i] - incoming[i];
      netSum += netDebit;
      const positiveDebit = netDebit > 0n ? netDebit : 0n;
      const closeBalance = policy.balance - netDebit;
      if (positiveDebit > policy.spendCap) return;
      if (positiveDebit > policy.periodBudgetRemaining) return;
      if (closeBalance < policy.protectedReserve) return;
      if (incoming[i] === 0n && policy.allowZeroReceipt === false) return;
      if (incoming[i] !== 0n && incoming[i] < policy.minimumReceipt) return;
      balances.push({
        participantId: policy.id,
        grossIncoming: incoming[i].toString(),
        grossOutgoing: outgoing[i].toString(),
        netDebit: netDebit.toString(),
        endingBalance: closeBalance.toString(),
      });
    }
    if (netSum !== 0n) throw new Error('Internal verifier error: participant net positions do not conserve value');

    const priorityTotals = tierOrder.map((priority) => {
      let tierAmount = 0n;
      for (let i = 0; i < round.obligations.length; i += 1) {
        if (round.obligations[i].priority === priority) tierAmount += checkerAmounts[i];
      }
      return { priority: priority.toString(), discharged: tierAmount.toString() };
    });
    const candidate = { amounts: [...checkerAmounts], total, balances, priorityTotals };
    checkerFeasible += 1n;
    let isBetter = checkerBest === null;
    if (checkerBest !== null) {
      for (let i = 0; i < priorityTotals.length; i += 1) {
        const currentTier = BigInt(priorityTotals[i].discharged);
        const bestTier = BigInt(checkerBest.priorityTotals[i].discharged);
        if (currentTier !== bestTier) {
          isBetter = currentTier > bestTier;
          break;
        }
        if (i === priorityTotals.length - 1 && candidate.total !== checkerBest.total) {
          isBetter = candidate.total > checkerBest.total;
        }
      }
      if (!isBetter && candidate.total === checkerBest.total
        && canonicalizeJson(priorityTotals) === canonicalizeJson(checkerBest.priorityTotals)) {
        for (let i = 0; i < checkerAmounts.length; i += 1) {
          if (candidate.amounts[i] !== checkerBest.amounts[i]) {
            isBetter = candidate.amounts[i] > checkerBest.amounts[i];
            break;
          }
        }
      }
    }
    if (isBetter) checkerBest = candidate;
  }

  function enumerateForCheck(index) {
    if (index === round.obligations.length) {
      inspectAssignment();
      return;
    }
    const edge = round.obligations[index];
    for (let units = 0n; units <= checkerSteps[index]; units += 1n) {
      checkerAmounts[index] = units * edge.step;
      enumerateForCheck(index + 1);
    }
  }
  enumerateForCheck(0);

  const checkerStatus = checkerBest === null ? 'INFEASIBLE' : 'OPTIMAL';
  const checkerResult = {
    schemaVersion: 1,
    roundId: round.roundId,
    status: checkerStatus,
    inputDigest: digestRound(round),
    selectedDischarges: checkerBest === null ? [] : round.obligations.map((edge, index) => ({
      obligationId: edge.id,
      discharged: checkerBest.amounts[index].toString(),
      residualLiability: (edge.remaining - checkerBest.amounts[index]).toString(),
    })),
    participantSettlement: checkerBest?.balances ?? [],
    objective: checkerBest === null ? null : {
      priorityTotals: checkerBest.priorityTotals,
      totalDischarged: checkerBest.total.toString(),
    },
    certificate: {
      algorithm: REFERENCE_SOLVER_VERSION,
      complete: checkedAssignments === completeSearchSpace,
      searchSpace: completeSearchSpace.toString(),
      evaluatedAssignments: checkedAssignments.toString(),
      feasibleAssignments: checkerFeasible.toString(),
    },
  };
  const expected = checkerResult;
  if (canonicalizeJson(expected) !== canonicalizeJson(suppliedResult)) {
    throw new Error('Clearing result or exhaustive-search certificate does not match independent recomputation');
  }
  return { valid: true, status: expected.status, inputDigest: expected.inputDigest };
}
