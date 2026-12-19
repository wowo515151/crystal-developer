import { inspectJson } from '../../contracts/src/json.js';
import { immutable } from '../../core/src/composition.js';
import { invalid, limited,                         } from '../../core/src/rational.js';
import { normalizeNativeSpecies,                    } from '../../core/src/species.js';
import { canonicalReactionKey, validateReaction,                                             } from '../../core/src/reaction.js';
import { validateProcessRecipe, validateProcessState,                                                                    } from '../../core/src/process.js';
                                                                                      

export const plannerProfile = Object.freeze({ maxSpecies: 128, maxProducers: 64, maxPurchases: 128, maxTargets: 16, maxStates: 2000, maxDepth: 32, maxRoutes: 16, maxFrontier: 2000, maxEdges: 2048, maxMilliseconds: 10000, maxBytes: 2097152 });
export const plannerMethods = Object.freeze([{ source: 'https://ocw.mit.edu/courses/6-034-artificial-intelligence-fall-2010/f0d6c16f941891b8a270b9b6f5358b98_MIT6_034F10_tutor01.pdf', method: 'Bounded best-first agenda, entire frontier sorted by explicit heuristic; no optimality/completeness guarantee under limits.' },
  { source: 'https://aima.cs.berkeley.edu/4th-ed/pdfs/newchap03.pdf', method: 'Canonical reached-state set removes identical decision states. This is equality pruning, not a proof of economic dominance or optimality.' }]);
                                                                                                                                                                                                                                
                                                                                                                                                 
                                                                                                                                                                       
                                                                                 
                                                                                                                                                                                                             
                                                                                                                  
                                                                                                                             
                                                                                                                                                                                                                                                                                    
                                                                                           
                                                                                                                                                                                                                                                             
                                                                                                                                                                       
                                                                                                                                                                                                                                                             
const nativeIndices = new WeakMap                          ();
export function indexData(index               )            { const data = nativeIndices.get(index); if (!data) invalid('Planner index must originate from actual catalogue validation'); return data; }
export function canonical(value         )         { if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']'; if (value && typeof value === 'object') return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical((value                           )[key])).join(',') + '}'; return JSON.stringify(value)          ; }
export function object(value         , fields                   , required                    = fields)                          { if (!value || typeof value !== 'object' || Array.isArray(value)) invalid('Planner data object required'); const data = value                           ; if (Object.keys(data).some(key => !fields.includes(key)) || required.some(key => !Object.hasOwn(data, key))) invalid('Unexpected/missing planner field'); return data; }
export function identifier(value         )                          { if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(value)) invalid('Invalid bounded planner identity'); }
export function array(value         , max        , min = 0)                             { if (!Array.isArray(value) || value.length < min) invalid('Planner collection required'); if (value.length > max) limited('Planner collection ceiling exceeded'); }
function texts(value         , max = 128)                            { array(value, max); for (const text of value) if (typeof text !== 'string' || !text.length || text.length > 2048) invalid('Bounded planner reference/limitation required'); }
export function materialStateKey(state                     , species               )         {
  const { id: _id, evidence: _evidence, purity, ...physical } = state;
  const p = purity.status === 'known' ? { status: purity.status, value: purity.value, basis: purity.basis } : purity;
  return canonical({ speciesId: species.speciesId, composition: species.composition, charge: species.charge, speciesState: species.state, phaseId: species.phaseId ?? null, physical, purity: p });
}
export function normalizePlannerStock(value         , contracts                   , arithmetic                    )            {
  inspectJson(value, { maxBytes: 524288, maxDepth: 40, maxNodes: 20000 }); const data = object(value, ['id', 'origin', 'species', 'state', 'offered', 'supply', 'moisture'], ['id', 'origin', 'species', 'state', 'offered']); identifier(data.id);
  if (!['stock', 'purchase', 'reservoir'].includes(data.origin          )) invalid('Unknown planner stock origin');
  const pc                   = { validateProvenance: contracts.validateProvenance, validateReaction: value => validateReaction(value, contracts, arithmetic) };
  const species = normalizeNativeSpecies(data.species, contracts, arithmetic), state = validateProcessState(data.state, pc), offered = object(data.offered, ['value', 'unit', 'basis']);
  if (state.speciesId !== species.speciesId || state.identity.status === 'known' && (state.identity.value.compositionId !== species.composition.id || state.identity.value.phaseId !== species.phaseId)) invalid('Stock state and full species identity disagree');
  if (!['kg', 'g', 'mol-active-equivalent'].includes(offered.unit          ) || typeof offered.basis !== 'string' || offered.basis !== species.speciesId + '/' + species.composition.id + '/' + species.composition.basis) invalid('Stock needs explicit supported species/formula basis');
  const n = typeof offered.value === 'string' && offered.value.includes('.') ? arithmetic.decimal(offered.value) : arithmetic.positive(offered.value          ); if (arithmetic.isZero(n) || arithmetic.text(arithmetic.sub(arithmetic.positive('1000000000'), n)).startsWith('-')) limited('Stock amount outside positive planner profile');
  // Supply/moisture records are retained and checked again by the independent forward evaluator before any complete route.
  return immutable({ ...JSON.parse(JSON.stringify(data)), species, state }             );
}

export function buildProducerIndex(value         , contracts                   , createArithmetic                          , context                     )                {
  const wire = inspectJson(value, { maxBytes: plannerProfile.maxBytes, maxNodes: 80000, maxDepth: 40, maxArrayLength: 2048 }); const raw = object(value, ['scope', 'species', 'producers', 'purchases']);
  const s = object(raw.scope, ['id', 'version', 'coverage', 'references', 'limitations', 'allowedSpeciesIds', 'allowedProducerIds', 'allowedPurchaseIds']); identifier(s.id); if (typeof s.version !== 'string' || !s.version.length || s.version.length > 128 || !['partial', 'complete-within-declared-scope'].includes(s.coverage          )) invalid('Finite catalogue version/coverage required');
  for (const key of ['references', 'limitations', 'allowedSpeciesIds', 'allowedProducerIds', 'allowedPurchaseIds']         ) texts(s[key]);
  for (const key of ['allowedSpeciesIds', 'allowedProducerIds', 'allowedPurchaseIds']         ) { for (const id of s[key]            ) identifier(id); if (new Set(s[key]            ).size !== (s[key]            ).length) invalid('Duplicate scope allowlist entry'); }
  array(raw.species, 128); array(raw.producers, 64); array(raw.purchases, 128);
  const scope = immutable(JSON.parse(JSON.stringify(s))                ), species = new Map                       (), states = new Map                       (), diagnostics                      = [], arithmetic = createArithmetic();
  for (const input of raw.species) { const record = normalizeNativeSpecies(input, contracts, arithmetic); if (species.has(record.speciesId)) invalid('Duplicate catalogue species identity'); species.set(record.speciesId, record); }
  for (const key of scope.allowedSpeciesIds) if (!species.has(key)) invalid('Allowed species absent from finite catalogue');
  const pc                   = { validateProvenance: contracts.validateProvenance, validateReaction: value => validateReaction(value, contracts, createArithmetic()) };
  const material = (state                     )                => { const full = state.speciesId && species.get(state.speciesId); if (!full) invalid('Process state lacks full catalogue species record'); if (state.identity.status === 'known' && (state.identity.value.compositionId !== full.composition.id || state.identity.value.phaseId !== full.phaseId)) invalid('Process state composition/phase differs from full species'); const key = materialStateKey(state, full), record = immutable({ key, state, species: full }); states.set(key, record); return record; };
  const producers                    = [], producerIds = new Set        ();
  for (const input of raw.producers) {
    const p = object(input, ['id', 'recipe', 'reaction', 'unknownLosses'], ['id', 'recipe', 'unknownLosses']); identifier(p.id); if (producerIds.has(p.id)) invalid('Duplicate producer identity'); producerIds.add(p.id); texts(p.unknownLosses, 64);
    const recipe = validateProcessRecipe(p.recipe, pc); let reaction                            , rejected = false;
    const note = (code        , message        ) => { diagnostics.push({ code, message, recordId: p.id           }); rejected = true; };
    if (!scope.allowedProducerIds.includes(p.id)) note('PRODUCER_DISALLOWED', 'Producer excluded by explicit scope allowlist');
    if (recipe.steps.length !== 1) note('PROFILE_UNSUPPORTED', 'Planner/flow profile requires one process step per producer');
    if (p.reaction !== undefined) { const result = validateReaction(p.reaction, contracts, createArithmetic()); if (!result.record || result.status === 'not-conserved' || result.status === 'invalid') note('REACTION_REJECTED', 'Reaction did not recompute to a conserved supported record'); reaction = result.record;
      if (reaction && (reaction.direction !== 'forward' || [...reaction.reactants, ...reaction.products].some(term => term.kind === 'electron'))) note('PROFILE_UNSUPPORTED', 'Reverse/electron producer profile is unsupported');
      for (const term of reaction ? [...reaction.reactants, ...reaction.products] : []) if (term.kind === 'material' && canonical(species.get(term.species.speciesId)) !== canonical(term.species)) invalid('Reaction full species record differs from catalogue identity');
    }
    const inputs = recipe.inputs.map(id => material(recipe.states.find(state => state.id === id) )), outputs = recipe.outputs.map(id => material(recipe.states.find(state => state.id === id) ));
    if ([...inputs, ...outputs].some(item => !scope.allowedSpeciesIds.includes(item.species.speciesId))) note('SPECIES_DISALLOWED', 'Producer contains disallowed required species');
    const step = recipe.steps[0]; if (!step) continue;
    if (step.reactionId !== reaction?.id || !reaction && (inputs.length !== 1 || outputs.length !== 1)) note('PROFILE_UNSUPPORTED', 'Explicit reaction/process link or one-to-one nonreaction producer required');
    if (reaction && (reaction.reactants.length !== inputs.length || reaction.products.length !== outputs.length || reaction.reactants.some(term => !inputs.some(i => i.species.speciesId === (term.kind === 'material' ? term.species.speciesId : term.speciesId))) || reaction.products.some(term => !outputs.some(i => i.species.speciesId === (term.kind === 'material' ? term.species.speciesId : term.speciesId))))) note('REACTION_PORTS_MISSING', 'All AND reactants and products require distinct process ports');
    if (outputs.length > 1 && [step.fractions.recovery, step.fractions.acceptance].some(f => f.status !== 'known' || arithmetic.text(arithmetic.decimal(f.value)) !== '1')) note('PROFILE_UNSUPPORTED', 'Nonunit or unknown shared coproduct recovery/acceptance is unsupported');
    const quantityStatus = p.unknownLosses.length || ['conversion', 'recovery', 'acceptance'].some(role => step.fractions[role                ].status !== 'known') ? 'unknown' : 'known';
    if (step.compatibility.status === 'incompatible') note('PROCESS_INCOMPATIBLE', 'Producer compatibility is explicitly incompatible');
    if (rejected) continue;
    const canonicalKey = canonical({ reaction: reaction ? canonicalReactionKey(reaction, createArithmetic()) : null, inputs: inputs.map(i => i.key).sort(), outputs: outputs.map(i => i.key).sort(), operation: step.operation, fractions: step.fractions, equipment: step.equipment.classId, conditions: step.conditions, resources: step.resources });
    producers.push(immutable({ id: p.id, recipe, ...(reaction ? { reaction } : {}), unknownLosses: [...p.unknownLosses]            , inputs, outputs, canonicalKey, quantityStatus, diagnostics: [] }                   ));
  }
  for (const key of scope.allowedProducerIds) if (!producerIds.has(key)) invalid('Allowed producer absent from catalogue');
  const purchases                    = [], purchaseIds = new Set        (), offerLotIds = new Set        ();
  for (const input of raw.purchases) { const p = object(input, ['id', 'stock']); identifier(p.id); if (purchaseIds.has(p.id)) invalid('Duplicate purchase identity'); purchaseIds.add(p.id); const stock = normalizePlannerStock(p.stock, contracts, createArithmetic());
    if (offerLotIds.has(stock.id)) invalid('One physical purchase lot cannot be duplicated under multiple offers'); offerLotIds.add(stock.id);
    const full = species.get(stock.species.speciesId); if (!full || canonical(full) !== canonical(stock.species)) invalid('Purchase full species record differs from catalogue');
    if (!scope.allowedPurchaseIds.includes(p.id) || !scope.allowedSpeciesIds.includes(stock.species.speciesId)) { diagnostics.push({ code: 'PURCHASE_DISALLOWED', message: 'Offer excluded by explicit scope allowlist', recordId: p.id }); continue; }
    if (stock.origin !== 'purchase' && stock.origin !== 'reservoir') invalid('Catalogue offer must explicitly be a purchase/reservoir'); purchases.push(immutable({ id: p.id, stock, material: material(stock.state) })); }
  for (const key of scope.allowedPurchaseIds) if (!purchaseIds.has(key)) invalid('Allowed purchase absent from catalogue');
  producers.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0); purchases.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const keyed =    (items              , keys                                ) => { const map = new Map                      (); for (const item of items) for (const key of new Set(keys(item))) map.set(key, Object.freeze([...(map.get(key) ?? []), item])); return map; };
  const producerMap = keyed(producers, p => p.outputs.map(o => o.key)), consumerMap = keyed(producers, p => p.inputs.map(i => i.key)), purchaseMap = keyed(purchases, p => [p.material.key]);
  const index                = immutable({ scope, states: [...states.values()].sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0), producers, purchases, diagnostics,
    producersFor: (key        ) => producerMap.get(key) ?? Object.freeze([]), consumersFor: (key        ) => consumerMap.get(key) ?? Object.freeze([]), purchasesFor: (key        ) => purchaseMap.get(key) ?? Object.freeze([]) });
  nativeIndices.set(index, Object.freeze({ contracts, createArithmetic, context, source: canonical(value), bytes: wire.bytes, species: Object.freeze([...species.values()]) })); return index;
}
