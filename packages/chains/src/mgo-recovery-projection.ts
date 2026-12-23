import { inspectJson } from '../../contracts/src/json.ts';
import { FinancialArithmetic } from '../../economics/src/decimal.ts';
import { mgoDolomiteRouteReferenceId, sealMgoLiteratureRouteReference, verifyMgoLiteratureRouteReference } from '../../data/src/mgo-process-reference.ts';
import { sha256Text } from './sha256.ts';

const feedBasis = 'MgO-mass-in-dolomite-ore';
const productBasis = 'MgO-mass-in-synthesized-powder';
const fail = (): never => { throw Object.assign(Error('Invalid source-bound MgO recovery projection.'), { code: 'VALIDATION_FAILED' }); };
const active = (signal?: AbortSignal) => {
  if (signal?.aborted) throw Object.assign(Error('Request cancelled.'), { code: 'CANCELLED' });
};
function object(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).sort().join(',') !== [...keys].sort().join(',')) fail();
  return value as Record<string, unknown>;
}
/** The reference is sealed by the existing documentary route service. */
export async function getDeclaredMgoRecoveryRoute(signal?: AbortSignal) {
  active(signal);
  const route = await sealMgoLiteratureRouteReference(sha256Text, mgoDolomiteRouteReferenceId);
  active(signal);
  if (!await verifyMgoLiteratureRouteReference(route, sha256Text)) fail();
  active(signal);
  return route;
}

/** Conditional constituent-mass projection for the single reviewed route. */
export async function projectDeclaredMgoRecovery(raw: unknown, signal?: AbortSignal) {
  active(signal);
  inspectJson(raw, { maxBytes: 2048, maxDepth: 5, maxNodes: 32, maxProperties: 12 });
  const input = object(raw, ['routeReference', 'feed', 'productBasis']);
  const reference = object(input.routeReference, ['id', 'bindingSHA256']);
  const feed = object(input.feed, ['status', 'material', 'basis', 'value', 'unit', 'rationale']);
  if (reference.id !== mgoDolomiteRouteReferenceId || typeof reference.bindingSHA256 !== 'string' ||
      !/^[a-f0-9]{64}$/.test(reference.bindingSHA256) || input.productBasis !== productBasis ||
      feed.status !== 'user-assumption' || feed.material !== 'Teioualt dolomite ore' || feed.basis !== feedBasis ||
      !['kg', 'g'].includes(feed.unit as string) || typeof feed.value !== 'string' ||
      !/^(?:0|[1-9][0-9]*)(?:\.[0-9]{1,18})?$/.test(feed.value) || feed.value.replace('.', '').length > 30 ||
      typeof feed.rationale !== 'string' || !feed.rationale.trim() || feed.rationale.length > 256) fail();
  const route = await getDeclaredMgoRecoveryRoute(signal);
  if (reference.bindingSHA256 !== route.bindingSHA256) fail();
  const routeData = object(route.route, ['profile', 'input', 'reportedOperations', 'nominalChemistry', 'intermediateOutput', 'oxideOutput']);
  const oxide = routeData.oxideOutput as Record<string, unknown>;
  const recovery = oxide.recoveryRate as Record<string, unknown>;
  if (recovery.unit !== '%' || recovery.value !== '97.2') fail();
  const math = new FinancialArithmetic();
  const value = feed.value as string;
  const kg = feed.unit === 'g' ? math.div(value, '1000') : math.normalize(value);
  if (math.compare(kg, '0') <= 0 || math.compare(kg, '1000000000000') > 0) fail();
  const fraction = math.div(recovery.value as string, '100');
  const recovered = math.mul(kg, fraction);
  active(signal);
  return {
    kind: 'conditional-mgo-recovery-projection' as const, version: 1,
    routeReference: { id: route.id, bindingSHA256: route.bindingSHA256 },
    feed: { status: 'user-assumption' as const, material: feed.material, basis: feedBasis,
      value, unit: feed.unit, rationale: feed.rationale },
    reported: { recoveryRate: recovery, source: route.source, status: 'source-reported-ratio' as const },
    modeledRecoveredMgO: { value: recovered, unit: 'kg' as const, basis: productBasis },
    acceptedProductMass: null, totalPowderMass: null, manufacturingCost: null, energy: null,
    physicalQualification: false as const,
    limitations: ['Conditional application of the reported ratio to a user-assumed MgO constituent mass.',
      'Absolute source masses, accepted grade/cut, energy and cost remain unknown.',
      'Reported purity does not establish total powder mass or accepted output.'],
  };
}
