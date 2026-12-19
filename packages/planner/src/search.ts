import { inspectJson } from '../../contracts/src/json.ts';
import { immutable } from '../../core/src/composition.ts';
import { invalid, limited, type Rational, type RationalArithmetic } from '../../core/src/rational.ts';
import { validateProductSpec, type NativeProductSpec } from '../../core/src/process.ts';
import { evaluateMaterialFlow, speciesAmountBasis, type FlowStock, type FlowOperation, type MaterialFlowContext, type MaterialFlowScenario, type MaterialFlowResult } from '../../core/src/material-flow.ts';
import { array, canonical, identifier, indexData, materialStateKey, normalizePlannerStock, object, plannerProfile, type ProducerIndex, type MaterialState, type IndexedProducer, type IndexedPurchase, type PlannerDiagnostic } from './index.ts';

export interface PlannerLimits { readonly maxStates: number; readonly maxDepth: number; readonly maxRoutes: number; readonly maxFrontier: number; readonly maxEdges: number; readonly maxMilliseconds: number; readonly maxBytes: number }
export const defaultPlannerLimits: PlannerLimits = Object.freeze({ maxStates: 256, maxDepth: 16, maxRoutes: 4, maxFrontier: 256, maxEdges: 512, maxMilliseconds: 1000, maxBytes: 2097152 });
export interface PlannerRequest { readonly id: string; readonly targets: readonly { readonly id: string; readonly spec: NativeProductSpec }[]; readonly inventory: readonly FlowStock[]; readonly unknownPolicy: 'reject' | 'keep'; readonly limits: PlannerLimits }
export interface PlannerServices { readonly createArithmetic: () => RationalArithmetic; readonly context: MaterialFlowContext; readonly now: () => number; readonly yieldControl: () => Promise<void>; readonly digest: (source: string) => Promise<string>; readonly signal?: { readonly aborted: boolean } }
export interface PlannedRoute { readonly id: string; readonly qualification: 'validated' | 'conditional'; readonly producerIds: readonly string[]; readonly purchaseIds: readonly string[]; readonly scenario: MaterialFlowScenario; readonly forward: MaterialFlowResult; readonly canonicalKey: string; readonly priority: { readonly selectedOperations: number; readonly unresolvedStates: number }; readonly optimality: 'not_proven' }
export interface IncompleteSelection { readonly reason: 'unknown-quantity' | 'unsupplied-input'; readonly producerIds: readonly string[]; readonly purchaseIds: readonly string[];
  readonly knownDemands: readonly { readonly stateKey: string; readonly mol: string }[]; readonly unknownInputs: readonly { readonly producerId: string; readonly inputStateKey: string; readonly reason: string }[] }
export interface PlannerOutcome { readonly targetId: string; readonly state: 'found' | 'no_route_in_scope' | 'missing_data' | 'unsupported' | 'limited' | 'cancelled'; readonly routes: readonly PlannedRoute[]; readonly conditionalRoutes: readonly PlannedRoute[];
  readonly incompleteSelections: readonly IncompleteSelection[];
  readonly exploration: 'exhausted_within_scope' | 'truncated' | 'cancelled'; readonly stop: string; readonly reasons: readonly PlannerDiagnostic[]; readonly expandedStates: number; readonly prunedDuplicates: number; readonly attemptedAlternatives: number; readonly elapsedMilliseconds: number; readonly optimality: 'not_proven' }
export interface PlannerResult { readonly requestId: string; readonly scenarioHash: string; readonly scope: ProducerIndex['scope']; readonly limits: PlannerLimits; readonly outcomes: readonly PlannerOutcome[]; readonly limitations: readonly string[] }
type Decision = { producer?: string; purchases: string[] };
type SearchState = { root: MaterialState; choices: Map<string, Decision>; depth: number; key: string; priority: number };
function decimalNumber(value: number): string { const [mantissa, exponent] = String(value).split('e'); if (exponent === undefined) return mantissa; const [whole, tail = ''] = mantissa.split('.'), digits = whole + tail, point = whole.length + Number(exponent); if (point < -39 || point > 40) limited('Target decimal scale exceeds planner profile'); return point <= 0 ? '0.' + '0'.repeat(-point) + digits : point >= digits.length ? digits + '0'.repeat(point - digits.length) : digits.slice(0, point) + '.' + digits.slice(point); }

/** Bounded best-first decision search; every complete numerical candidate is recomputed by CD029, never accepted by a copied search flag. */
export async function planRoutes(index: ProducerIndex, value: unknown, services: PlannerServices): Promise<PlannerResult> {
  const data = indexData(index), requestWire = inspectJson(value, { maxBytes: plannerProfile.maxBytes, maxDepth: 40, maxNodes: 80000 }), requestSnapshot: unknown = JSON.parse(JSON.stringify(value)), raw = object(requestSnapshot, ['id', 'targets', 'inventory', 'unknownPolicy', 'limits']); identifier(raw.id); array(raw.targets, 16, 1); array(raw.inventory, 128);
  const requestId = raw.id, unknownPolicy = raw.unknownPolicy, createArithmetic = services.createArithmetic, clock = services.now, yieldControl = services.yieldControl, digest = services.digest, signal = services.signal;
  const contextInput = { equipment: services.context.equipment, molarMasses: services.context.molarMasses ?? [] }, contextWire = inspectJson(contextInput, { maxBytes: plannerProfile.maxBytes, maxDepth: 40, maxNodes: 80000 });
  const contextCopy = JSON.parse(JSON.stringify(contextInput)) as Pick<MaterialFlowContext, 'equipment' | 'molarMasses'>, context: MaterialFlowContext = immutable({ ...contextCopy, reactionRecords: new Map<string, unknown>() });
  if (raw.unknownPolicy !== 'reject' && raw.unknownPolicy !== 'keep') invalid('Explicit unknown-evidence policy required');
  const l = object(raw.limits, Object.keys(defaultPlannerLimits)); for (const key of Object.keys(defaultPlannerLimits) as (keyof PlannerLimits)[]) if (!Number.isSafeInteger(l[key]) || (l[key] as number) < 1 || (l[key] as number) > plannerProfile[key]) invalid('Planner limit is outside native finite ceiling: ' + key);
  const limits = immutable({ ...l } as unknown as PlannerLimits); let arithmetic = createArithmetic();
  const zero = () => arithmetic.signed('0'), one = () => arithmetic.positive('1'), parse = (s: string) => s.includes('.') ? arithmetic.decimal(s) : arithmetic.signed(s);
  const cmp = (a: Rational, b: Rational) => { const d = arithmetic.text(arithmetic.sub(a, b)); return d === '0' ? 0 : d.startsWith('-') ? -1 : 1; };
  const positive = (n: Rational) => cmp(n, zero()) > 0;
  const cap = (n: Rational) => { if (cmp(n, zero()) < 0 || cmp(n, arithmetic.positive('1000000000')) > 0) limited('Planner amount exceeds nominal profile'); return n; };
  const copyChoices = (choices: Map<string, Decision>) => new Map([...choices].map(([key, choice]) => [key, { ...choice, purchases: [...choice.purchases] }]));
  const stateKey = (root: MaterialState, choices: Map<string, Decision>) => canonical({ root: root.key, choices: [...choices].sort(([a], [b]) => a < b ? -1 : 1).map(([key, d]) => [key, d.producer ?? null, [...d.purchases].sort()]) });
  const targets = raw.targets.map(input => { const t = object(input, ['id', 'spec']); identifier(t.id); return { id: t.id, spec: validateProductSpec(t.spec) }; }); if (new Set(targets.map(t => t.id)).size !== targets.length) invalid('Duplicate target outcome identity');
  const inventory = raw.inventory.map(input => normalizePlannerStock(input, data.contracts, createArithmetic())); if (new Set(inventory.map(lot => lot.id)).size !== inventory.length) invalid('Duplicate inventory identity');
  for (const stock of inventory) if (stock.origin !== 'stock' && stock.origin !== 'reservoir' || !index.scope.allowedSpeciesIds.includes(stock.species.speciesId)) invalid('Inventory must be owned/reservoir stock within explicit scope');
  for (const stock of inventory) if (canonical(data.species.find(s => s.speciesId === stock.species.speciesId)) !== canonical(stock.species)) invalid('Inventory full species record differs from validated catalogue');
  if (inventory.some(stock => index.purchases.some(p => p.stock.id === stock.id))) invalid('Owned stock and offered purchase cannot duplicate one lot identity');
  const producers = new Map(index.producers.map(p => [p.id, p])), purchases = new Map(index.purchases.map(p => [p.id, p]));
  const model = (s: MaterialState['species']) => context.molarMasses?.find(m => m.speciesId === s.speciesId && m.compositionId === s.composition.id && m.formulaBasis === s.composition.basis);
  const mol = (amount: { value: string; unit: string; basis: string }, s: MaterialState['species']): Rational | null => { if (amount.basis !== speciesAmountBasis(s)) return null; const n = parse(amount.value); if (!positive(n)) invalid('Positive planning amount required'); if (amount.unit === 'mol' || amount.unit === 'mol-active-equivalent') return cap(n); if (amount.unit !== 'kg' && amount.unit !== 'g') return null; const m = model(s); if (!m) return null; return cap(arithmetic.div(amount.unit === 'g' ? arithmetic.div(n, arithmetic.positive('1000')) : n, arithmetic.decimal(m.value))); };
  const stockAmount = (stock: FlowStock) => { if (stock.state.purity.status !== 'known') return null; const offered = mol(stock.offered, stock.species); return offered === null ? null : cap(arithmetic.mul(offered, arithmetic.decimal(stock.state.purity.value))); };
  const allMaterials = new Map(index.states.map(s => [s.key, s]));
  for (const stock of inventory) { const m: MaterialState = { key: materialStateKey(stock.state, stock.species), state: stock.state, species: stock.species }; allMaterials.set(m.key, m); }
  const base = new Map<string, { stock: FlowStock; amount: string | null; offerId?: string }[]>();
  for (const stock of inventory) { const key = materialStateKey(stock.state, stock.species), list = base.get(key) ?? [], n = stockAmount(stock); list.push({ stock, amount: n === null ? null : arithmetic.text(n) }); base.set(key, list); }
  const scenarioSource = canonical({ catalogue: data.source, request: requestSnapshot, context: contextInput });
  const scenarioHash = await digest(scenarioSource); if (!/^[a-f0-9]{64}$/.test(scenarioHash)) invalid('Trusted digest must return lowercase SHA256');
  const outcomes: PlannerOutcome[] = [];
  const targetMatches = (m: MaterialState, spec: NativeProductSpec) => { const s = m.state; if (s.identity.status === 'known' && (s.identity.value.compositionId !== spec.target.compositionId || spec.target.phaseMatchPolicy === 'exact' && s.identity.value.phaseId !== spec.target.phaseId)) return false;
    for (const k of ['form', 'grade'] as const) { const actual = s[k], expected = spec[k]; if (actual.status === 'known' && expected.status === 'known' && actual.value !== expected.value) return false; }
    return !(s.purity.status === 'known' && cmp(arithmetic.decimal(s.purity.value), arithmetic.decimal(spec.minimumPurity)) < 0); };
  for (const target of targets) {
    arithmetic = createArithmetic();
    const start = clock(); if (!Number.isFinite(start)) invalid('Monotonic finite planner clock required'); let lastNow = start;
    const elapsed = () => { const now = clock(); if (!Number.isFinite(now) || now < lastNow) invalid('Planner clock moved backwards'); lastNow = now; return now - start; };
    const routes: PlannedRoute[] = [], conditionalRoutes: PlannedRoute[] = [], incompleteSelections: IncompleteSelection[] = [], reasons: PlannerDiagnostic[] = [], reached = new Set<string>(), routeKeys = new Set<string>(); let expandedStates = 0, prunedDuplicates = 0, attemptedAlternatives = 0, stop = 'EXHAUSTED', truncated = false, cancelled = false, sawMissing = false, sawUnsupported = false;
    const note = (code: string, message: string) => { if (!reasons.some(r => r.code === code && r.message === message) && reasons.length < 128) reasons.push({ code, message }); };
    const candidates = [...allMaterials.values()].filter(m => targetMatches(m, target.spec));
    const frontier: SearchState[] = candidates.map(root => ({ root, choices: new Map(), depth: 0, key: stateKey(root, new Map()), priority: 1 }));
    if (data.bytes + requestWire.bytes + contextWire.bytes > limits.maxBytes) { truncated = true; stop = 'DATA_LIMIT'; frontier.length = 0; }
    if (frontier.length > limits.maxFrontier) { frontier.length = limits.maxFrontier; truncated = true; note('FRONTIER_LIMIT', 'Target state candidates exceeded frontier limit'); }
    const chooseSources = (state: SearchState) => { const selected = new Map<string, IndexedProducer>(); for (const d of state.choices.values()) if (d.producer) selected.set(d.producer, producers.get(d.producer)!);
      const source = new Map<string, string>(); for (const [key, choice] of state.choices) if (choice.producer) source.set(key, choice.producer);
      for (const producer of [...selected.values()].sort((a, b) => a.id < b.id ? -1 : 1)) for (const output of producer.outputs) if (!source.has(output.key)) source.set(output.key, producer.id);
      return { selected, source }; };
    try { while (frontier.length) {
      if (signal?.aborted) { cancelled = true; stop = 'CANCELLED'; break; }
      if (elapsed() >= limits.maxMilliseconds) { truncated = true; stop = 'TIME_LIMIT'; break; }
      if (expandedStates >= limits.maxStates) { truncated = true; stop = 'STATE_LIMIT'; break; }
      await yieldControl(); if (signal?.aborted) { cancelled = true; stop = 'CANCELLED'; break; }
      frontier.sort((a, b) => a.priority - b.priority || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)); const state = frontier.shift()!;
      if (reached.has(state.key)) { prunedDuplicates++; continue; } reached.add(state.key); expandedStates++;
      const q = target.spec.acceptedQuantity; if (q.status !== 'known') { sawMissing = true; note('TARGET_AMOUNT_UNKNOWN', 'Target accepted amount is unknown'); continue; }
      const rootNeed = mol({ value: decimalNumber(q.value.value), unit: q.value.unit, basis: q.value.basis ?? '' }, state.root.species); if (rootNeed === null) { sawMissing = true; note('TARGET_BASIS_OR_MASS_MISSING', 'Target requires explicit matching material basis and mass model'); continue; }
      const { selected, source } = chooseSources(state); const dependencies = new Map<string, Set<string>>(); let edges = 0;
      for (const [id, p] of selected) { const d = new Set<string>(); for (const input of p.inputs) if (source.has(input.key)) d.add(source.get(input.key)!); dependencies.set(id, d); edges += p.inputs.length + p.outputs.length; }
      if (edges > limits.maxEdges || selected.size > 64) { truncated = true; note('GRAPH_LIMIT', 'Selected producer graph exceeded edge/operation profile'); continue; }
      // Consumer-before-supplier topological order lets every downstream demand aggregate before one supplier is scaled.
      const backward: string[] = []; while (backward.length < selected.size) { const next = [...selected.keys()].sort().find(id => !backward.includes(id) && ![...dependencies].some(([other, ds]) => !backward.includes(other) && ds.has(id))); if (!next) break; backward.push(next); }
      if (backward.length !== selected.size) { sawUnsupported = true; note('CYCLE_REJECTED', 'R1 dependency cycles/recycle cannot generate source-free material'); continue; }
      const depths = new Map<string, number>(); for (const id of backward) { const depth = depths.get(id) ?? 1; depths.set(id, depth); for (const next of dependencies.get(id)!) depths.set(next, Math.max(depths.get(next) ?? 1, depth + 1)); }
      if ([...depths.values()].some(depth => depth > limits.maxDepth)) { truncated = true; note('DEPTH_LIMIT', 'A branch exceeded selected dependency depth'); continue; }
      const pools = new Map<string, { stock: FlowStock; amount: Rational | null; offerId?: string }[]>(); for (const [key, lots] of base) pools.set(key, lots.map(lot => ({ ...lot, amount: lot.amount === null ? null : parse(lot.amount) })));
      for (const [key, decision] of state.choices) for (const offerId of decision.purchases) { const offer = purchases.get(offerId)!; const pool = pools.get(key) ?? []; pool.push({ stock: offer.stock, amount: stockAmount(offer.stock), offerId }); pools.set(key, pool); }
      const capacity = (key: string) => (pools.get(key) ?? []).reduce((sum, lot) => lot.amount === null ? sum : cap(arithmetic.add(sum, lot.amount)), zero());
      const demand = new Map<string, Rational>([[state.root.key, rootNeed]]), extents = new Map<string, Rational>(), unknownProducers = new Set<string>(); let unknown = false, zeroYield = false;
      const retainIncomplete = (reason: IncompleteSelection['reason']) => { if (incompleteSelections.length >= limits.maxRoutes) return; incompleteSelections.push({ reason, producerIds: [...selected.keys()].sort(), purchaseIds: [...new Set([...state.choices.values()].flatMap(d => d.purchases))].sort(), knownDemands: [...demand].map(([stateKey, n]) => ({ stateKey, mol: arithmetic.text(n) })), unknownInputs: [...unknownProducers].flatMap(id => selected.get(id)!.inputs.map(input => ({ producerId: id, inputStateKey: input.key, reason: 'Charged extent remains symbolic because an output conditional fraction/loss is unknown' }))) }); };
      const coefficient = (p: IndexedProducer, m: MaterialState, side: 'reactants' | 'products') => { if (!p.reaction) return one(); const term = p.reaction[side].find(t => (t.kind === 'material' ? t.species.speciesId : t.speciesId) === m.species.speciesId); if (!term) invalid('Indexed reaction port mismatch'); return arithmetic.positive(term.coefficient); };
      const outputFactor = (p: IndexedProducer, m: MaterialState) => { const f = p.recipe.steps[0].fractions; if (p.quantityStatus !== 'known' || f.conversion.status !== 'known' || f.recovery.status !== 'known' || f.acceptance.status !== 'known') return null; return arithmetic.mul(coefficient(p, m, 'products'), arithmetic.mul(arithmetic.decimal(f.conversion.value), arithmetic.mul(arithmetic.decimal(f.recovery.value), arithmetic.decimal(f.acceptance.value)))); };
      for (const id of backward) { const p = selected.get(id)!; let extent = zero(); for (const output of p.outputs) if (source.get(output.key) === id) { const need = demand.get(output.key) ?? zero(), deficit = arithmetic.sub(need, capacity(output.key)); if (!positive(deficit)) continue; const factor = outputFactor(p, output); if (factor === null) { unknown = true; unknownProducers.add(id); continue; } if (!positive(factor)) { zeroYield = true; continue; } const e = cap(arithmetic.div(deficit, factor)); if (cmp(e, extent) > 0) extent = e; }
        extents.set(id, extent); if (positive(extent)) for (const input of p.inputs) demand.set(input.key, cap(arithmetic.add(demand.get(input.key) ?? zero(), arithmetic.mul(extent, coefficient(p, input, 'reactants'))))); }
      if (unknown) { sawMissing = true; note('YIELD_OR_LOSS_UNKNOWN', 'Unknown conditional factors cannot be scaled into free positive output'); retainIncomplete('unknown-quantity'); continue; }
      if (zeroYield) { note('ZERO_YIELD', 'A known zero conditional fraction cannot satisfy positive demand'); continue; }
      const unresolved = [...demand].filter(([key, need]) => !source.has(key) && cmp(need, capacity(key)) > 0).sort(([a], [b]) => a < b ? -1 : 1);
      if (unresolved.length) {
        const [key] = unresolved[0], previous = state.choices.get(key) ?? { purchases: [] }, options: Decision[] = [];
        for (const purchase of index.purchasesFor(key)) if (!previous.purchases.includes(purchase.id)) options.push({ ...previous, purchases: [...previous.purchases, purchase.id].sort() });
        if (!previous.producer) for (const p of index.producersFor(key)) options.push({ ...previous, purchases: [...previous.purchases], producer: p.id });
        if (!options.length) { if ((pools.get(key) ?? []).some(l => l.amount === null)) { sawMissing = true; note('SUPPLY_AMOUNT_UNKNOWN', 'Required stock/assay/mass supply remains unknown'); } else note('REQUIRED_AND_INPUT_UNSUPPLIED', 'No allowed producer/purchase satisfies an aggregated required state within this finite scope'); retainIncomplete('unsupplied-input'); }
        for (const option of options) { attemptedAlternatives++; const choices = copyChoices(state.choices); choices.set(key, option); const nextKey = stateKey(state.root, choices); if (reached.has(nextKey)) { prunedDuplicates++; continue; } if (frontier.length >= limits.maxFrontier) { truncated = true; note('FRONTIER_LIMIT', 'Bounded agenda discarded an alternative'); continue; } frontier.push({ root: state.root, choices, depth: state.depth + 1, key: nextKey, priority: selected.size + unresolved.length }); }
        continue;
      }
      // Materialize one exact selected DAG. All pooled lots and produced coproducts share one withdrawal ledger.
      const flowStocks: FlowStock[] = [], opFlows: FlowOperation[] = [], available = new Map<string, { lotId: string; left: Rational }[]>(), selectedPurchases = new Set<string>(), usedLotIds = new Set<string>();
      const addPool = (key: string, lotId: string, left: Rational) => { const list = available.get(key) ?? []; list.push({ lotId, left }); available.set(key, list); };
      for (const [key, lots] of pools) for (const lot of lots) if (lot.amount !== null && positive(lot.amount) && demand.has(key)) { const lotId = lot.stock.id; if (usedLotIds.has(lotId)) invalid('Source lot identity was duplicated in selected pools'); usedLotIds.add(lotId); flowStocks.push(lot.stock); addPool(key, lotId, lot.amount); if (lot.offerId) selectedPurchases.add(lot.offerId); }
      const withdraw = (key: string, need: Rational) => { const bindings: { lotId: string; amount: { value: string; unit: 'mol'; basis: string } }[] = []; let remaining = need; const material = allMaterials.get(key)!; for (const lot of available.get(key) ?? []) { if (!positive(remaining)) break; const n = cmp(lot.left, remaining) < 0 ? lot.left : remaining; if (!positive(n)) continue; bindings.push({ lotId: lot.lotId, amount: { value: arithmetic.text(n), unit: 'mol', basis: speciesAmountBasis(material.species) } }); lot.left = arithmetic.sub(lot.left, n); remaining = arithmetic.sub(remaining, n); } if (positive(remaining)) invalid('Planner internal supply ledger incomplete'); return bindings; };
      for (const id of [...backward].reverse()) { const p = selected.get(id)!, extent = extents.get(id)!; if (!positive(extent)) continue; const opId = 'planner-op:' + opFlows.length;
        const feeds = p.inputs.flatMap(m => withdraw(m.key, arithmetic.mul(extent, coefficient(p, m, 'reactants'))).map(binding => ({ ...binding, stateId: m.state.id })));
        const outputs = p.outputs.map((m, i) => { let lotId = 'planner-lot:' + opFlows.length + ':' + i; while (usedLotIds.has(lotId)) lotId += ':x'; usedLotIds.add(lotId); const factor = outputFactor(p, m)!; addPool(m.key, lotId, arithmetic.mul(extent, factor)); return { stateId: m.state.id, lotId, disposition: i ? 'byproduct' as const : 'inventory' as const }; });
        opFlows.push({ id: opId, recipe: p.recipe, ...(p.reaction ? { reaction: p.reaction } : {}), extent: { value: arithmetic.text(extent), unit: 'mol-reaction', basis: p.reaction?.basis ?? 'processing:' + p.recipe.id }, feeds, outputs, unknownLosses: p.unknownLosses }); }
      const scenario: MaterialFlowScenario = { id: 'planned:' + target.id, stocks: flowStocks, operations: opFlows, targets: [{ id: target.id, spec: target.spec, withdrawals: withdraw(state.root.key, rootNeed) }] };
      const routeKey = canonical({ root: state.root.key, operations: [...selected.values()].filter(p => positive(extents.get(p.id) ?? zero())).map(p => ({ producer: p.canonicalKey, extentRatio: arithmetic.text(arithmetic.mul(extents.get(p.id)!, p.reaction ? arithmetic.positive(p.reaction.reactants[0].coefficient) : one())) })).sort((a, b) => canonical(a) < canonical(b) ? -1 : 1), purchases: [...selectedPurchases].sort(), inventory: flowStocks.filter(l => l.origin === 'stock').map(l => ({ state: materialStateKey(l.state, l.species), offered: l.offered })).sort((a, b) => canonical(a) < canonical(b) ? -1 : 1) });
      if (routeKeys.has(routeKey)) { prunedDuplicates++; continue; } routeKeys.add(routeKey);
      try {
        const forward = evaluateMaterialFlow(scenario, data.contracts, createArithmetic(), context);
        const failed = Object.entries(forward.checks).filter(([key, check]) => key !== 'financialCompleteness' && check.status === 'fail');
        if (failed.length || forward.targets.some(t => t.allocated === null)) { note('FORWARD_REJECTED', 'Independent flow check rejected candidate: ' + failed.map(([key]) => key).join(',')); continue; }
        const uncertain = Object.entries(forward.checks).some(([key, check]) => key !== 'financialCompleteness' && check.status === 'unknown');
        const route: PlannedRoute = immutable({ id: 'route:' + target.id + ':' + (routes.length + conditionalRoutes.length), qualification: uncertain ? 'conditional' : 'validated', producerIds: [...selected.keys()].filter(id => positive(extents.get(id) ?? zero())).sort(), purchaseIds: [...selectedPurchases].sort(), scenario, forward, canonicalKey: routeKey, priority: { selectedOperations: opFlows.length, unresolvedStates: 0 }, optimality: 'not_proven' });
        if (uncertain) { sawMissing = true; note('FORWARD_UNKNOWN', 'Structural candidate retains unknown physical/material checks'); if (unknownPolicy === 'keep') conditionalRoutes.push(route); }
        else routes.push(route);
      } catch (error) { const code = (error as { code?: string }).code; if (code === 'RESOURCE_LIMIT') { truncated = true; note('FORWARD_RESOURCE_LIMIT', 'Independent validator exhausted its finite profile'); } else { sawUnsupported ||= code === 'UNSUPPORTED_CAPABILITY'; note('FORWARD_REJECTED', 'Independent validator rejected candidate with ' + (code ?? 'internal error')); if (!code) throw error; } }
      // Reaching the result count does not erase earlier discarded branches.
      // An empty agenda is exhausted only if no earlier bound discarded work.
      if (routes.length + conditionalRoutes.length >= limits.maxRoutes && frontier.length > 0) { truncated = true; stop = 'ROUTE_LIMIT'; break; }
    } } catch (error) { if ((error as { code?: string }).code !== 'RESOURCE_LIMIT') throw error; truncated = true; stop = 'ARITHMETIC_OR_PROFILE_LIMIT'; note('RESOURCE_LIMIT', 'Request-local rational arithmetic or material profile was exhausted'); }
    if (!candidates.length) note('NO_MATCHING_STATE_IN_SCOPE', 'No declared phase/form/grade state matches this target; catalogue absence is not universal impossibility');
    if (stop === 'EXHAUSTED' && truncated) {
      const limitsHit = reasons.filter(reason => ['FRONTIER_LIMIT', 'DEPTH_LIMIT', 'GRAPH_LIMIT', 'FORWARD_RESOURCE_LIMIT'].includes(reason.code));
      stop = limitsHit.length === 1 ? limitsHit[0].code : 'BRANCH_LIMIT';
    }
    const state: PlannerOutcome['state'] = cancelled ? 'cancelled' : routes.length ? 'found' : truncated ? 'limited' : sawMissing || index.scope.coverage === 'partial' ? 'missing_data' : sawUnsupported || !index.producers.length && index.diagnostics.some(d => d.code === 'PROFILE_UNSUPPORTED') ? 'unsupported' : 'no_route_in_scope';
    outcomes.push(immutable({ targetId: target.id, state, routes, conditionalRoutes, incompleteSelections, exploration: cancelled ? 'cancelled' : truncated ? 'truncated' : 'exhausted_within_scope', stop, reasons, expandedStates, prunedDuplicates, attemptedAlternatives, elapsedMilliseconds: elapsed(), optimality: 'not_proven' }));
  }
  return immutable({ requestId, scenarioHash, scope: index.scope, limits, outcomes, limitations: ['Finite selected catalogue only; absence means no supported route within scope, never universal impossibility.', 'Best-first heuristic contains operation/unresolved-state counts only; no financial/thermodynamic score, economic dominance or global optimality proof.', 'One producer per exact material state plus finite purchases/stock; shared producer demand aggregated once and coproduct extent is the maximum required ratio.', 'Known numerical flows require exact matching basis and declared kg/mol models for mass; unknown fractions/models never create free output.', 'Only independent CD029 checks determine route qualification; finance stays unknown, and retained conditional routes are not reported as validated successes.', 'Cooperative async yields do not move CPU work off the calling thread; production large searches require an owned Worker and hard watchdog.'] });
}
