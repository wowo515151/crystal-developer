                                                                                       
import { inspectJson } from '../packages/contracts/src/json.js';
import { immutable, normalizeComposition } from '../packages/core/src/composition.js';
import { parseFormula } from '../packages/core/src/formula.js';
import { validateReaction,                                                                      } from '../packages/core/src/reaction.js';
import { assessRecipeProduct, validateProcessRecipe, validateProcessStep,                                                                                                                                            } from '../packages/core/src/process.js';
import { invalid,                                        } from '../packages/core/src/rational.js';
                                                                     

                                                                                                                                    
                                                                                                                                                                                                                                                                                                            
                                                                                                                                                                                                                                                          
                                                                                                         
                                                                                                                                                                                                 
                                                                                                                                                                                                                                                                                               
                                                                                                                                                                                                                                                                                                                                                                                            
                                                                                                                                                                                                                                                                   
                                                                                                                                                                                                              
                                                                                                                                                                                                                                     
                                                                                                                                                              
                                                                                                                                                 
                                                                                                                                                                                                                                                                                                
                                                                                                                                                                                             
function object(value         )                          { if (!value || typeof value !== 'object' || Array.isArray(value)) invalid('Recipe semantic object required'); return value                           ; }
function boundedArray(value         , max        )                             { if (!Array.isArray(value) || value.length > max) invalid('Recipe semantic array bound'); }

/** Native recomputation of observed data. Even mathematical conservation never grants source/phase/process review authority. */
export function reviewSolidStateRecipe(input         , contracts                   , createArithmetic                          , pin                             )                   {
  inspectJson(input, { maxBytes: 1048576, maxDepth: 40, maxNodes: 50000, maxArrayLength: 2048 });
  const raw = object(input), source = object(raw.source), quality = object(raw.quality);
  if (raw.schema !== 1 || !Number.isSafeInteger(raw.sourceOrdinal) || (raw.sourceOrdinal          ) < 0 || (raw.sourceOrdinal          ) >= 100000 || raw.id !== 'solid-state-recipes-9722159-v3:r' + raw.sourceOrdinal || source.datasetDOI !== '10.6084/m9.figshare.9722159.v3' || source.version !== 3 || source.fileId !== 17412674 || source.sha256 !== pin.sha256 || !/^[a-f0-9]{64}$/.test(pin.sha256) || source.license !== 'CC BY 4.0' || source.licenseURL !== 'https://creativecommons.org/licenses/by/4.0/' || source.recordIdentity !== 'array-index-within-exact-file-hash') invalid('Semantic source snapshot identity mismatch');
  if (typeof source.paperDOI !== 'string' || !/^10\.[0-9]{4,9}\/[A-Za-z0-9._;()/:+\-]{1,200}$/i.test(source.paperDOI) || typeof source.retrievedAt !== 'string' || !/^\d{4}-\d\d-\d\dT/.test(source.retrievedAt)) invalid('Factual DOI/retrieval metadata required');
  if (quality.extraction !== 'text_mined' || quality.review !== 'unreviewed' || quality.targetPhaseMatch !== 'unresolved' || quality.planning !== 'quarantined') invalid('Mined record cannot claim review/phase/planning authority');
  boundedArray(raw.precursors, 32); boundedArray(raw.operations, 32); const reactionRaw = object(raw.reaction); boundedArray(reactionRaw.reactants, 32); boundedArray(reactionRaw.products, 32); boundedArray(reactionRaw.elementSubstitution, 32);
  const record = raw                                   , arithmetic = createArithmetic(), reasons = new Set(['TEXT_MINED_SOURCE_UNREVIEWED', 'EXTERNAL_PHASE_MAPPING_UNRESOLVED', 'REACTION_STEP_BINDING_UNRESOLVED', 'SOURCE_CHRONOLOGY_UNVERIFIED', 'NO_EXECUTABLE_PLANNER_EXPORT']);
  const provenance             = { origin: 'heuristic', extraction: 'text_mined', review: 'unreviewed', phaseMatch: 'unresolved', sources: [{ id: 'source:solid-state:r' + record.sourceOrdinal, url: 'https://ndownloader.figshare.com/files/17412674', doi: record.source.datasetDOI, originalRecord: 'array-index:' + record.sourceOrdinal + '; reported paper DOI:' + record.source.paperDOI, snapshotVersion: '3', snapshotHash: pin.sha256, license: 'CC BY 4.0', retrievedAt: record.source.retrievedAt }], methodId: 'recipe:v3-native-semantic-review', methodVersion: '1', inputIds: [], limitations: ['Normalized text-mined assertions; not an experimental observation or reviewed operating procedure.', 'Paper DOI is citation metadata in the dataset; no source-paper content hash or direct paper review is asserted.'] };
  if (!contracts.validateProvenance(provenance)) invalid('Native review provenance contract rejected');
  const formulaChecks                                              = [], compositions = new Map                     ();
  const parse = (formula               , hash        )                     => {
    if (!/^[a-f0-9]{64}$/.test(hash)) invalid('Formula identity hash shape invalid');
    if (!formula) { formulaChecks.push({ formulaHash: hash, status: 'unsupported', reasons: ['No bounded interpretable source formula'] }); reasons.add('UNSUPPORTED_FORMULA'); return null; }
    const existing = compositions.get(formula); if (existing) return existing;
    try { const parsed = parseFormula(formula, contracts.elements, arithmetic), composition = normalizeComposition({ id: 'composition:r' + record.sourceOrdinal + ':' + hash, kind: 'composition', formulaLabel: formula, basis: parsed.basis, basisStatus: 'exact', elements: parsed.elements, provenance }, contracts, arithmetic); compositions.set(formula, composition); formulaChecks.push({ formulaHash: hash, status: 'parsed-nominal', reasons: [...parsed.interpretation] }); return composition; }
    catch (error) { const code = (error                     ).code; if (!code) throw error; formulaChecks.push({ formulaHash: hash, status: 'unsupported', reasons: [code] }); reasons.add('UNSUPPORTED_FORMULA'); return null; }
  };
  const materials = [record.target, ...record.precursors];
  for (const material of materials) {
    object(material); boundedArray(material.composition, 16); boundedArray(material.amountVariables, 32); boundedArray(material.elementVariables, 32);
    if (material.amountVariables.length || material.elementVariables.length || material.oxygenDeficiency || material.composition.some(part => part.amount.status !== 'exact-nominal' || part.unknownElementKeys > 0 || part.elements.some(element => element.amount.status !== 'exact-nominal'))) reasons.add('VARIABLE_OR_UNSPECIFIED_COMPOSITION');
    if (material.providerPhaseLookup?.id) reasons.add('LOWEST_ENERGY_MP_LOOKUP_IS_NOT_PHASE_EVIDENCE');
    parse(material.formula, material.formulaHash);
    // Compound ratios, including hydrates, are separately checked against the actual native formula parser.
    let total = new Map                  (), known = true;
    for (const part of material.composition) {
      const c = part.formula ? parseFormulaSafe(part.formula) : null;
      if (!c || part.amount.status !== 'exact-nominal' || !part.amount.value) { known = false; continue; }
      const coefficient = arithmetic.positive(part.amount.value);
      for (const entry of c.elements) { const n = arithmetic.mul(arithmetic.positive(entry.amount), coefficient), old = total.get(entry.element); total.set(entry.element, old ? arithmetic.add(old, n) : n); }
      for (const declared of part.elements) if (declared.amount.status === 'exact-nominal' && declared.amount.value) { const actual = c.elements.find(e => e.element === declared.element)?.amount ?? '0'; if (arithmetic.text(arithmetic.sub(arithmetic.signed(actual), arithmetic.positive(declared.amount.value))) !== '0') reasons.add('SOURCE_ELEMENT_DESCRIPTION_DIFFERS_FROM_FORMULA_COUNTS'); }
    }
    const label = material.formula && compositions.get(material.formula);
    if (known && label && [...new Set([...total.keys(), ...label.elements.map(e => e.element)])].some(element => arithmetic.text(arithmetic.sub(total.get(element) ?? arithmetic.signed('0'), arithmetic.signed(label.elements.find(e => e.element === element)?.amount ?? '0'))) !== '0')) reasons.add('FORMULA_LABEL_DIFFERS_FROM_STRUCTURED_COMPOUND_RATIOS');
  }
  function parseFormulaSafe(formula        ) { try { return parseFormula(formula, contracts.elements, arithmetic); } catch (error) { if (!(error                     ).code) throw error; reasons.add('UNSUPPORTED_COMPOUND_FORMULA'); return null; } }
  let reaction                            = null, termsKnown = true;
  const side = (terms                 ) => terms.flatMap(term => { const composition = parse(term.formula, term.formulaHash); if (!composition || term.amount.status !== 'exact-nominal' || !term.amount.value) { termsKnown = false; reasons.add('SYMBOLIC_OR_INVALID_REACTION_TERM'); return []; }
    const species                = { speciesId: 'species:r' + record.sourceOrdinal + ':' + term.formulaHash, composition, state: { status: 'unknown', reason: 'Source equation alone does not establish physical state/reservoir availability' }, charge: { status: 'unknown', reason: 'No explicit species charge metadata in the selected structured record' } };
    return [{ kind: 'material'         , species, coefficient: arithmetic.positiveText(arithmetic.positive(term.amount.value)) }]; });
  const reactants = side(record.reaction.reactants), products = side(record.reaction.products);
  if (termsKnown && reactants.length && products.length) {
    const sourceReaction                 = { id: 'reaction:' + record.id, basis: 'as-entered source equation nominal mol extent', reactants, products, direction: 'forward', reverse: { status: 'not-authorized' }, conditions: { id: 'conditions:' + record.id, limitations: ['Source atmosphere/availability and reaction-to-operation binding require review'] }, evidence: { references: [provenance.sources[0].id], provenance }, phaseSpecificity: 'unresolved' };
    reaction = validateReaction(sourceReaction, contracts, createArithmetic());
  }
  const elementBalance                                     = !reaction?.conservation ? 'unsupported' : reaction.conservation.residuals.some(v => v !== '0') ? 'not-conserved' : reaction.conservation.basisExact ? 'nominal-conserved' : 'indeterminate';
  if (elementBalance !== 'nominal-conserved') reasons.add('NATIVE_ELEMENT_BALANCE_NOT_ESTABLISHED'); reasons.add('SPECIES_CHARGE_AND_STATE_UNRESOLVED');
  const precursorLabels = new Set(record.precursors.flatMap(p => p.formula ? [p.formula] : [])), unlisted = record.reaction.reactants.filter(term => !term.formula || !precursorLabels.has(term.formula)); if (unlisted.length) reasons.add('REACTION_FEED_OR_RESERVOIR_NOT_IN_PRECURSOR_METADATA');
  const unknown = { status: 'unknown'         , reasons: ['No independently reviewed material quantity/state/equipment/yield evidence from this source assertion'] }, evidence = { status: 'unknown'         , reasons: ['Text-mined operation label and conditions are not validated process suitability'] };
  const pc                   = { validateProvenance: contracts.validateProvenance, validateReaction: value => validateReaction(value, contracts, createArithmetic()) };
  const steps                      = [], states                        = []; let rejected = false, unsupported = 0;
  const state = (index        )                      => ({ id: 'state:r' + record.sourceOrdinal + ':' + index, identity: unknown, form: unknown, grade: unknown, dimensions: unknown, purity: unknown, propertyConditions: {}, evidence });
  states.push(state(0));
  for (const op of record.operations) {
    if (!op.nativeOperation) { unsupported++; reasons.add('UNMAPPED_OPERATION_CATEGORY'); continue; }
    if ([...op.temperatures, ...op.times].some(series => !series.canonical)) reasons.add('CONDITION_UNITS_OR_VALUES_UNRESOLVED');
    let temperature                                                ;
    if (op.temperatures.length === 1 && op.temperatures[0].canonical?.unit === 'K') { const t = op.temperatures[0].canonical; const explicitPoint = t.values.length === 1 && (t.lower === null || t.upper === null), explicitRange = t.values.length === 0 && t.lower !== null && t.upper !== null, lower = explicitPoint ? t.values[0] : explicitRange ? t.lower : null, upper = explicitPoint ? t.values[0] : explicitRange ? t.upper : null; if (lower !== null && upper !== null) { const number = (v        ) => { const [n, d = '1'] = v.split('/'); return Number(n) / Number(d); }; temperature = { lower: { value: number(lower), unit: 'K', basis: 'absolute-temperature' }, upper: { value: number(upper), unit: 'K', basis: 'absolute-temperature' } }; } else reasons.add('MULTIPLE_OR_PARTIAL_TEMPERATURE_ALTERNATIVES'); }
    states.push(state(states.length)); const input = states[states.length - 2].id, output = states[states.length - 1].id;
    const step                    = { id: 'step:r' + record.sourceOrdinal + ':' + op.ordinal, operation: op.nativeOperation, inputs: [{ stateId: input, amount: unknown }], outputs: [{ stateId: output, amount: unknown }], reservoirSpeciesIds: [], equipment: { classId: 'equipment:unresolved-source', capacity: unknown }, batchLoad: unknown, conditions: { ...(temperature ? { temperature } : {}), atmosphere: op.atmosphere.values.length === 1 ? { status: 'known', value: op.atmosphere.values[0] } : unknown }, elapsedSeconds: unknown, activeLaborSeconds: unknown, resources: [], fractions: { conversion: unknown, recovery: unknown, acceptance: unknown, purity: unknown }, compatibility: { status: 'unknown', evidence, limitations: ['No binding between this mined operation and material/reaction transition has been reviewed'] } };
    try { steps.push(validateProcessStep(step, pc)); } catch (error) { const code = (error                     ).code; if (!code) throw error; rejected = true; reasons.add('PROCESS_STEP_REJECTED:' + code); }
  }
  let assessment                           = null;
  if (steps.length && !rejected && !unsupported) {
    try { const recipe               = validateProcessRecipe({ id: 'recipe:' + record.id, states, inputs: [states[0].id], outputs: [states[states.length - 1].id], steps, evidence }, pc);
      const targetComposition = record.target.formula ? compositions.get(record.target.formula) : undefined, spec                    = { id: 'spec:' + record.id, target: { compositionId: targetComposition?.id ?? 'composition:unresolved-source', phaseMatchPolicy: 'composition_only' }, form: unknown, grade: unknown, dimensions: [], minimumPurity: '0', acceptedQuantity: unknown, propertyConditions: {} };
      assessment = assessRecipeProduct(recipe, spec, recipe.outputs[0], { equipment: unknown, reactionRecords: new Map() }, pc);
    } catch (error) { const code = (error                     ).code; if (!code) throw error; rejected = true; reasons.add('PROCESS_RECIPE_REJECTED:' + code); }
  }
  if (record.reaction.elementSubstitution.length) reasons.add('ELEMENT_SUBSTITUTION_RETAINED_NOT_APPLIED');
  return immutable({ id: record.id, sourceOrdinal: record.sourceOrdinal, planning: 'quarantined', sourceReview: 'unreviewed', extraction: 'text_mined', phaseMatch: 'unresolved', formulaChecks, elementBalance, reaction, process: { schema: rejected ? 'rejected' : unsupported || !steps.length ? 'unsupported' : 'validated', validatedSteps: steps.length, unsupportedSteps: unsupported, assessment, reactionStepBinding: 'unresolved', chronology: 'unverified-source-list' }, precursorCoverage: { matched: record.reaction.reactants.length - unlisted.length, unlistedReactantFormulaHashes: unlisted.map(t => t.formulaHash) }, reasons: [...reasons], provenance });
}
