import {
  BridgeFault
} from '../../../packages/runner/src/bridge.ts';
import {
  evaluateMaterialFlow,
  type MaterialFlowContext,
  type MaterialFlowScenario
} from '../../../packages/core/src/material-flow.ts';
import {
  assessRecipeProduct,
  type ProcessContracts,
  type KnownProcessQuantity
} from '../../../packages/core/src/process.ts';
import {
  validateReaction
} from '../../../packages/core/src/reaction.ts';
import {
  convertQuantity
} from '../../../packages/core/src/properties.ts';
import type { ReactionContracts } from '../../../packages/core/src/reaction.ts';
import type { RationalArithmetic } from '../../../packages/core/src/rational.ts';

type Mutable<T> = T extends object ? { -readonly [K in keyof T]: Mutable<T[K]> } : T;
function clone<T>(value: T): Mutable<T> {
  return JSON.parse(JSON.stringify(value));
}
type AssessmentServices = { readonly contracts: ReactionContracts; readonly createRational: () => RationalArithmetic };
/** Recompute the actual flow, then supply its physical ledger to the metadata checker.
 * Financial strings never become physical quantities. Fractions are evaluated by CD029,
 * not repeated here. The target inventory check supersedes declaration-only port checks.
 */
export function assessR1Product(source: MaterialFlowScenario, context: MaterialFlowContext, services: AssessmentServices) {
  const arithmetic = services.createRational(),
  flow = evaluateMaterialFlow(source, services.contracts, arithmetic, context),
  target = source.targets[0];
  if (!target) throw new BridgeFault('DATA_INCOMPLETE', 'An actual accepted target is required');
  const operation = source.operations.find(operation => operation.outputs.some(output => target.withdrawals.some(withdrawal => withdrawal.lotId === output.lotId)));
  if (!operation) throw new BridgeFault('UNSUPPORTED', 'Actual final product producer is unavailable');
  const output = operation.outputs.find(output => target.withdrawals.some(withdrawal => withdrawal.lotId === output.lotId));
  if (!output) throw new BridgeFault('DATA_INCOMPLETE', 'Final product state is unavailable');
  const dynamic = clone(operation.recipe),
  step = dynamic.steps[0];
  const physical = (amount: {
    value: string;
    unit: string;
    basis: string
  }
  | null): KnownProcessQuantity => {
    if (!amount) return {
      status: 'unknown',
      reasons: ['Actual forward ledger amount is unknown']
    };
    const [n,
    d = '1'] = amount.value.split('/'),
    value = Number(n)/Number(d);
    if (!Number.isFinite(value) || amount.value !== '0' && value === 0) throw new BridgeFault('RESOURCE_LIMIT', 'Physical ledger projection overflow/underflow');
    return {
      status: 'known',
      value: {
        value,
        unit: amount.unit,
        basis: amount.basis
      }
    };
  };
  const charged = flow.streams.filter(stream => stream.operationId === operation.id && stream.category === 'charged');
  for (const port of step.inputs) {
    const stream = charged.find(stream => stream.id === operation.id + ':charged:' + port.stateId);
    port.amount = clone(physical(stream?.amount ?? null));
  }
  const requestedUnit = target.spec.acceptedQuantity.status === 'known' ? target.spec.acceptedQuantity.value.unit: 'mol';
  for (const port of step.outputs) {
    const binding = operation.outputs.find(output => output.stateId === port.stateId),
    stream = binding && flow.streams.find(stream => stream.id === binding.lotId + ':' + binding.disposition);
    port.amount = clone(physical(requestedUnit === 'kg' || requestedUnit === 'g' ? stream?.mass ?? null: stream?.amount ?? null));
  }
  const basis = 'charged:' + operation.recipe.id,
  unit = step.batchLoad.status === 'known' ? step.batchLoad.value.unit: step.equipment.capacity.status === 'known' ? step.equipment.capacity.value.lower.unit: 'mol';
  if (unit === 'kg' || unit === 'g') {
    const balance = flow.massBalances.find(balance => balance.operationId === operation.id);
    step.batchLoad = clone(physical(balance?.chargedKg === null || balance?.chargedKg === undefined ? null: {
      value: balance.chargedKg,
      unit: 'kg',
      basis
    }));
    if (step.batchLoad.status === 'known')step.batchLoad = {
      status: 'known',
      value: convertQuantity(step.batchLoad.value, unit)
    };
  } else {
    let total = arithmetic.signed('0'),
    known = true;
    for (const stream of charged) {
      if (!stream.amount) {
        known = false;
        break;
      }
      total = arithmetic.add(total, arithmetic.signed(stream.amount.value));
    }
    step.batchLoad = clone(physical(known ? {
      value: arithmetic.text(total),
      unit: 'mol',
      basis
    }: null));
  }
  const contracts: ProcessContracts = {
    validateProvenance: services.contracts.validateProvenance,
    validateReaction: record => validateReaction(record, services.contracts, services.createRational())
  };
  const assessment = assessRecipeProduct(dynamic, target.spec, output.stateId, context, contracts),
  checks = clone(assessment.checks),
  actualTarget = flow.targets.find(candidate => candidate.id === target.id);
  checks.acceptedQuantity = clone(actualTarget?.checks.inventory ?? {
    status: 'unknown',
    reasons: [{
      code: 'FLOW_TARGET_UNAVAILABLE',
      message: 'Actual target allocation is unavailable'
    }]
  });
  return {
    ...assessment,
    checks,
    flow
  };
}
