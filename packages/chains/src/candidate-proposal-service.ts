import source from '../../candidates/reference/jvasp-8555.json' with { type: 'json' };
import kclAnalog from '../../candidates/reference/kcl-confined-evaporation-analog.json' with { type: 'json' };
import titaniumSource from '../../candidates/reference/jvasp-5.json' with { type: 'json' };
import { ProposalAuthority, proposalCanonical, type ProposalBatch, type ProposalRequest, type PrototypeBundle, type SelectionPolicy, type PrototypePin } from '../../candidates/src/proposals.ts';
import { ownedCatalogueContracts } from '../../projects/src/owned-project-contracts.ts';
import { inspectJson } from '../../contracts/src/json.ts';
import { executePlannedChain, freezeChain, orderTypedChain, type TypedChainDefinition } from './chain-executor.ts';
import { sha256Text } from './sha256.ts';
import { CandidateScreenAuthority, type ReferenceCollection, type ScopePin, type OxidationPolicy } from '../../candidates/src/screen.ts';
import terminalDemo from '../../candidates/reference/terminal-demo-v2.json' with { type: 'json' };
import { TerminalHypothesisAuthority, terminalHypothesisProfile, phaseResolvedTerminalMethod, type TerminalTemplatePack, type TerminalBudget } from '../../candidates/src/terminal-hypotheses.ts';
import { buildProducerIndex } from '../../planner/src/index.ts';
import { RationalArithmetic } from '../../core/src/rational.ts';

/** Native-owned selections. Adding an entry requires review of both canonical pins and source rights. */
interface Selection { parentId: string; policyId: string; label: string; prototype: PrototypeBundle; policy: SelectionPolicy; pin: PrototypePin }
const selections: readonly Selection[] = [{
  parentId: 'JVASP-8555', policyId: 'policy:JVASP-8555-Na-K', label: 'JARVIS JVASP-8555 NaCl · Na to K or unchanged',
  prototype: source.prototype as unknown as PrototypeBundle, policy: source.policy as unknown as SelectionPolicy,
  pin: { prototypeSHA256: 'd63649967b2012e9da9b683ddbb6e5b0444ca960ca01587eebc0fe9b5cb8385a',
    policySHA256: '4100ac294f51dbb6f30f8fff7092a3a6f364b1a1bcb7934333c58f0cfbae7305', scope: 'reviewed-source-prototype' }
}, {
  parentId: 'JVASP-5', policyId: 'policy:JVASP-5-Ti-Zr', label: 'JARVIS JVASP-5 TiO2 · Ti to Zr or unchanged',
  prototype: titaniumSource.prototype as unknown as PrototypeBundle, policy: titaniumSource.policy as unknown as SelectionPolicy,
  pin: { prototypeSHA256: '68cbf8778796a1cc26427db08bd3f0eec287bb518825d1fe4f528d7da2e60ccc',
    policySHA256: '81f99e54850e67e9a40611ca02e222a43e2e098a1badd263d511b3cfc3ef2cf1', scope: 'reviewed-source-prototype' }
}];
/** Opt-in native operator contract; it grants no scientific admission. */
export const declaredCandidateOperator = Object.freeze({
  id: 'candidate-substitution@1', input: 'candidate-selection@1', output: 'hypothetical-batch@1',
  kind: 'operator', method: 'ordered-whole-site-substitution-v1', scientificAdmission: false,
});
const operators = Object.freeze({
  [declaredCandidateOperator.id]: declaredCandidateOperator,
  'candidate-generation-screen@1': { input: 'candidate-selection@1', output: 'candidate-scope-screen@1', kind: 'operator', method: 'native-issued-batch-scoped-screen-v1' },
  'candidate-terminal-demo@1': { input: 'candidate-terminal-selection@1', output: 'candidate-terminal-hypotheses@1', kind: 'operator', method: 'native-issued-batch-phase-resolved-demo-v2' },
  'candidate-terminal-issued@1': { input: 'candidate-terminal-issued-selection@1', output: 'candidate-terminal-hypotheses@1', kind: 'operator', method: phaseResolvedTerminalMethod },
});
const hash = (value: unknown) => sha256Text(proposalCanonical(value));
const active = (signal?: AbortSignal) => {
  if (signal?.aborted) throw Object.assign(new Error('Candidate request cancelled.'), { code: 'CANCELLED' });
};
// A live proposal is the only downstream authority. Copies remain inert.
const issuedProposals = new WeakMap<object, { owner: ProposalAuthority; batch: ProposalBatch }>();
function check(value: unknown): asserts value {
  if (!value) throw Object.assign(new Error('Invalid declared candidate selection.'), { code: 'VALIDATION_FAILED' });
}
export interface DeclaredCandidateRequest extends ProposalRequest { parentId: string; policyId: string }
function authority() {
  return new ProposalAuthority(selections.map(selection => selection.pin), {
    contracts: ownedCatalogueContracts, Fraction: undefined, hash: sha256Text,
    yieldControl: () => new Promise(resolve => setTimeout(resolve, 0)),
  });
}
export async function declaredCandidateChoices(signal?: AbortSignal) {
  active(signal);
  const owner = authority();
  const choices = [];
  for (const selection of selections) {
    const token = await owner.admit(selection.prototype, selection.policy);
    active(signal);
    choices.push({ parentId: selection.parentId, policyId: selection.policyId, label: selection.label,
      pin: token, limits: { ...selection.policy.limits } });
  }
  return freezeChain(choices);
}
function selectRequest(raw: unknown, signal?: AbortSignal) {
  inspectJson(raw, { maxBytes: 4096, maxDepth: 4, maxNodes: 32 });
  const value = raw as DeclaredCandidateRequest;
  check(value && Object.keys(value).length === 5 && ['parentId', 'policyId', 'runId', 'seed', 'budget'].every(key => Object.hasOwn(value, key)) &&
    typeof value.parentId === 'string' && typeof value.policyId === 'string' &&
    typeof value.runId === 'string' && typeof value.seed === 'string' &&
    /^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(value.runId) && /^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(value.seed) &&
    value.budget && Object.keys(value.budget).length === 3 &&
    ['maxCandidates', 'maxTuples', 'maxSiteVisits'].every(key => Object.hasOwn(value.budget, key)));
  const request = JSON.parse(JSON.stringify(value)) as DeclaredCandidateRequest;
  const matches = selections.filter(item => item.parentId === request.parentId && item.policyId === request.policyId);
  check(matches.length === 1);
  const selection = matches[0];
  for (const [count, maximum] of [[request.budget.maxCandidates, selection.policy.limits.maxCandidates],
    [request.budget.maxTuples, selection.policy.limits.maxTuples], [request.budget.maxSiteVisits, selection.policy.limits.maxSiteVisits]])
    check(Number.isSafeInteger(count) && count >= 1 && count <= maximum);
  active(signal);
  return { request, selection };
}
/** The caller selects a native-admitted pair, never supplies a prototype, policy or backend. */
export async function runDeclaredCandidateProposal(raw: unknown, signal?: AbortSignal) {
  const { request, selection } = selectRequest(raw, signal);
  const definition: TypedChainDefinition = {
    schemaVersion: 1, id: 'candidate-source-selection',
    nodes: [{ id: 'propose', operator: 'candidate-substitution@1', parameters: {}, binding: { input: 'selection' } }],
    outputs: ['propose'], limits: { maxNodes: 1, concurrency: 1, timeoutMs: 10000, runTimeoutMs: 15000 },
  };
  const order = orderTypedChain(definition.nodes, definition.outputs, operators, (_node, input, port) => {
    check(input === 'selection' && port === 'candidate-selection@1');
  });
  const plan = freezeChain({ definition, inputs: request, order, definitionSHA256: await hash(definition), inputsSHA256: await hash(request) });
  active(signal);
  const issuance: { value?: { owner: ProposalAuthority; batch: ProposalBatch } } = {};
  const execution = await executePlannedChain(plan, async (_node, _parent, taskSignal) => {
    active(taskSignal);
    const owner = authority();
    const token = await owner.admit(selection.prototype, selection.policy);
    active(taskSignal);
    const batch = await owner.generate(token, { runId: request.runId, seed: request.seed, budget: request.budget }, { signal: taskSignal });
    active(taskSignal);
    issuance.value = { owner, batch };
    return { value: batch, receipt: { operator: declaredCandidateOperator.id, inputPort: declaredCandidateOperator.input,
      outputPort: declaredCandidateOperator.output, method: declaredCandidateOperator.method,
      parentId: selection.parentId, policyId: selection.policyId,
      prototypeSHA256: token.prototypeSHA256, policySHA256: token.policySHA256, geometry: 'hypothetical-unrelaxed', scientificQualification: false } };
  }, signal);
  active(signal);
  const output = execution.outputs[0];
  if (output.status !== 'succeeded' || !output.artifact)
    throw Object.assign(new Error('Candidate execution unavailable.'), { code: output.code ?? 'OPERATOR_FAILED' });
  const batch = output.artifact.value as ProposalBatch;
  const result = freezeChain({ kind: 'declared-candidate-proposal' as const, version: 1, trust: 'native-produced' as const,
    scientificQualification: false as const, batch, operatorReceipt: output.receipt, executionSHA256: output.artifact.sha256,
    definitionSHA256: execution.definitionSHA256, inputsSHA256: execution.inputsSHA256 });
  check(issuance.value);
  issuance.value.owner.bindCapturedBatch(issuance.value.batch, batch);
  issuedProposals.set(result, issuance.value);
  return result;
}

// This is a bounded comparison set, not a public catalogue or experimental phase registry.
// The source records are the same reviewed, attributed parent records used above.
const referenceCollection: ReferenceCollection = {
  schema: 1, id: 'reference:reviewed-source-parents', version: 'v1', snapshotDate: '2026-12-01',
  sourceIds: ['jarvis-dft-6815699-v11'],
  searchScope: 'Only the two retained source-computed JARVIS parent structures JVASP-8555 and JVASP-5; no external catalogue or experimental phase search.',
  entries: [
    { id: 'reference:JVASP-8555', prototype: source.prototype as unknown as PrototypeBundle },
    { id: 'reference:JVASP-5', prototype: titaniumSource.prototype as unknown as PrototypeBundle },
  ].map(({ id, prototype }) => ({
    id, composition: prototype.composition, phase: prototype.phase, structure: prototype.structure,
  })),
};
const referencePin: ScopePin = {
  referenceSHA256: '9808d06a074e7c9d093fc730c773b64380e5778275138dc5303491db5298c525',
  referenceKind: 'reviewed-reference-snapshot', oxidationSHA256: null, oxidationKind: null,
};
// Conditional conventional chloride/oxide bookkeeping for these exact native products only.
const formalPolicy: OxidationPolicy = { schema: 1, id: 'policy:formal-binary-kcl-zro2-v1',
  states: [{ element: 'Cl', oxidation: -1 }, { element: 'K', oxidation: 1 },
    { element: 'O', oxidation: -2 }, { element: 'Zr', oxidation: 4 }] };
const formalSHA256 = '7cda96cbb2d2bed457be1d6ef38114186b59b95a4a5a15d18d5618797dd4f6e0';
function eligibleFormalPolicy(selection: Selection, batch: ProposalBatch): OxidationPolicy | null {
  const cases = [
    { parent: 'JVASP-8555', policy: 'policy:JVASP-8555-Na-K',
      prototype: 'd63649967b2012e9da9b683ddbb6e5b0444ca960ca01587eebc0fe9b5cb8385a',
      policyHash: '4100ac294f51dbb6f30f8fff7092a3a6f364b1a1bcb7934333c58f0cfbae7305',
      target: 'K', counts: { K: 1, Cl: 1 } },
    { parent: 'JVASP-5', policy: 'policy:JVASP-5-Ti-Zr',
      prototype: '68cbf8778796a1cc26427db08bd3f0eec287bb518825d1fe4f528d7da2e60ccc',
      policyHash: '81f99e54850e67e9a40611ca02e222a43e2e098a1badd263d511b3cfc3ef2cf1',
      target: 'Zr', counts: { O: 4, Zr: 2 } },
  ];
  const scope = cases.find(item => item.parent === selection.parentId && item.policy === selection.policyId &&
    item.prototype === batch.admission.prototypeSHA256 && item.policyHash === batch.admission.policySHA256);
  if (!scope || !batch.candidates.length) return null;
  return batch.candidates.every(candidate => {
    const parent = candidate.generation.parent;
    const actual = new Map<string, string>(candidate.composition.elements.map(entry => [entry.element, entry.amount]));
    return parent.prototypeSHA256 === scope.prototype && parent.policySHA256 === scope.policyHash &&
      candidate.generation.transforms.length === 1 && candidate.generation.transforms[0].targetElement === scope.target &&
      actual.size === 2 && Object.entries(scope.counts).every(([element, count]) => actual.get(element) === String(count));
  }) ? formalPolicy : null;
}

/** Generate and screen inside one native authority boundary. Serialized batches cannot be admitted here. */
export async function runDeclaredCandidateScreen(raw: unknown, signal?: AbortSignal) {
  const { request, selection } = selectRequest(raw, signal);
  const definition: TypedChainDefinition = {
    schemaVersion: 1, id: 'candidate-source-selection-screen',
    nodes: [{ id: 'screen', operator: 'candidate-generation-screen@1', parameters: {}, binding: { input: 'selection' } }],
    outputs: ['screen'], limits: { maxNodes: 1, concurrency: 1, timeoutMs: 10000, runTimeoutMs: 15000 },
  };
  const order = orderTypedChain(definition.nodes, definition.outputs, operators, (_node, input, port) => {
    check(input === 'selection' && port === 'candidate-selection@1');
  });
  const plan = freezeChain({ definition, inputs: request, order, definitionSHA256: await hash(definition), inputsSHA256: await hash(request) });
  active(signal);
  const execution = await executePlannedChain(plan, async (_node, _parent, taskSignal) => {
    active(taskSignal);
    const owner = authority();
    const token = await owner.admit(selection.prototype, selection.policy);
    active(taskSignal);
    const batch = await owner.generate(token, { runId: request.runId, seed: request.seed, budget: request.budget }, { signal: taskSignal });
    active(taskSignal);
    const oxidation = eligibleFormalPolicy(selection, batch);
    const pin: ScopePin = oxidation ? { ...referencePin, oxidationSHA256: formalSHA256,
      oxidationKind: 'native-reviewed-oxidation-states' } : referencePin;
    const screen = new CandidateScreenAuthority([pin], {
      contracts: ownedCatalogueContracts, hash: sha256Text, Fraction: undefined,
      yieldControl: async () => { active(taskSignal); await new Promise(resolve => setTimeout(resolve, 0)); active(taskSignal); },
    });
    const scope = await screen.admitReference(referenceCollection, oxidation);
    active(taskSignal);
    const result = await screen.screen(owner, batch, scope);
    active(taskSignal);
    return { value: result, receipt: { parentId: selection.parentId, policyId: selection.policyId,
      prototypeSHA256: token.prototypeSHA256, policySHA256: token.policySHA256,
      referenceSHA256: referencePin.referenceSHA256, oxidationPolicy: pin.oxidationSHA256, scientificQualification: false } };
  }, signal);
  active(signal);
  const output = execution.outputs[0];
  if (output.status !== 'succeeded' || !output.artifact)
    throw Object.assign(new Error('Candidate screening unavailable.'), { code: output.code ?? 'OPERATOR_FAILED' });
  const screening = output.artifact.value;
  return freezeChain({ kind: 'declared-candidate-screen' as const, version: 1, trust: 'native-produced' as const,
    scientificQualification: false as const, screening, executionSHA256: output.artifact.sha256,
    definitionSHA256: execution.definitionSHA256, inputsSHA256: execution.inputsSHA256 });
}

// A single independently published powder-diffraction record. These facts do
// not supply a complete ordered cell and cannot enter the arrangement matcher.
const kclDiffractionContext = freezeChain({
  id: 'nbs:circ539v1:section2.38:table39', formula: 'KCl', specimen: 'Mallinckrodt Chemical Works KYD-1',
  method: 'X-ray powder diffraction', temperatureCelsius: 25, cubicLatticeAngstrom: 6.2931,
  reportedSpaceGroup: 'Fm-3m', spaceGroupBasis: 'Prior Bragg work cited by the source',
  pressure: 'unreported', completeSiteCoordinates: false, occupancies: 'unreported',
  attribution: {
    author: 'Howard E. Swanson and Eleanor Tatge', title: 'Standard X-ray Diffraction Powder Patterns, NBS Circular 539, volume 1',
    year: 1953, doi: '10.6028/NBS.CIRC.539v1', section: '2.38, table 39',
    url: 'https://doi.org/10.6028/NBS.CIRC.539v1',
    rights: 'US federal government work, generally public domain in the United States',
    rightsURL: 'https://www.nist.gov/open/license',
    adaptation: 'Selected factual fields only. No diffraction table or narrative reproduced.',
  },
});

/** Separate contextual comparison against one experimental record. The
 * existing two-parent arrangement screen and its denominator remain intact.
 * Only a freshly generated native screen can supply the candidate here.
 */
export async function runDeclaredCandidateReferenceContext(raw: unknown, signal?: AbortSignal) {
  const result = await runDeclaredCandidateScreen(raw, signal);
  active(signal);
  const screening = result.screening as Awaited<ReturnType<CandidateScreenAuthority['screen']>>;
  const candidates = screening.batch.candidates.map(candidate => {
    const parent = candidate.generation.parent;
    const composition = candidate.composition.elements;
    const counts = new Map(composition.map(entry => [entry.element, entry.amount]));
    const k = Number(counts.get('K')), cl = Number(counts.get('Cl'));
    const eligible = parent.prototypeSHA256 === 'd63649967b2012e9da9b683ddbb6e5b0444ca960ca01587eebc0fe9b5cb8385a' &&
      parent.policySHA256 === '4100ac294f51dbb6f30f8fff7092a3a6f364b1a1bcb7934333c58f0cfbae7305' &&
      candidate.generation.transforms.length === 1 && candidate.generation.transforms[0].targetElement === 'K' &&
      counts.size === 2 && Number.isSafeInteger(k) && k > 0 && k === cl;
    return { candidateId: candidate.id, geometryStatus: candidate.geometryStatus,
      compositionContext: eligible ? 'matches-reported-KCl' as const : 'no-composition-match' as const,
      referenceId: eligible ? kclDiffractionContext.id : null,
      candidateSpaceGroup: 'not-determined' as const, prototypeAssignment: 'not-established' as const,
      geometryComparison: 'unknown-incomplete-reference-sites' as const,
      conditionsComparison: 'unestablished-candidate-conditions' as const,
      modelApplicability: 'not-evaluated' as const, disposition: 'abstained' as const };
  });
  active(signal);
  return freezeChain({ kind: 'declared-candidate-reference-context' as const, version: 1,
    scientificQualification: false as const, screen: result, context: {
      referenceDenominator: 1, reference: kclDiffractionContext, candidates,
      limitations: ['Composition context only. The source provides no complete site model for arrangement comparison.',
        'Source lattice and reported space group describe the measured reference. Candidate geometry is unrelaxed.',
        'No candidate phase, properties, stability, prototype, or global novelty is established.'],
    } });
}

// This installed pack is authored software demonstration data, never a physical route.
const terminalDemoSHA256 = '33e0511bc98c1093087d2c4296c4456352bc1c7e66e116181a1285c55efdc201';
export const declaredTerminalSource = Object.freeze({
  method: 'candidate-terminal-issued@1', templatePackSHA256: terminalDemoSHA256,
  templatePackKind: 'synthetic-fixture', indexPolicy: 'demo-empty-precursor-coverage@2',
});
export const declaredTerminalDemo = Object.freeze({
  templateId: 'demo:terminal-template', label: 'Synthetic phase-identity demonstration',
  kind: 'synthetic-fixture' as const, physicallyAdmittedChoices: 0,
});
export interface DeclaredTerminalConfiguration {
  templateId: typeof declaredTerminalDemo.templateId;
  requiredForm: 'powder' | 'film' | 'single-crystal' | 'dense-ceramic';
  budget: TerminalBudget;
}
/** Select the installed synthetic pack only. This does not admit caller data. */
export function captureDeclaredTerminalConfiguration(raw: unknown): DeclaredTerminalConfiguration {
  inspectJson(raw, { maxBytes: 4096, maxDepth: 5, maxNodes: 32 });
  const input = raw as DeclaredTerminalConfiguration;
  check(input && Object.keys(input).length === 3 && ['templateId', 'requiredForm', 'budget'].every(key => Object.hasOwn(input, key)) &&
    input.templateId === declaredTerminalDemo.templateId && ['powder', 'film', 'single-crystal', 'dense-ceramic'].includes(input.requiredForm) &&
    input.budget && Object.keys(input.budget).length === 6);
  for (const key of ['maxAttempts', 'maxHypotheses', 'maxSiteVisits', 'maxBalanceOperations', 'maxRouteCalls', 'maxRouteTargets'] as const)
    check(Object.hasOwn(input.budget, key) && Number.isSafeInteger(input.budget[key]) && input.budget[key] >= 1 &&
      input.budget[key] <= terminalHypothesisProfile[key]);
  return freezeChain(JSON.parse(JSON.stringify(input)) as DeclaredTerminalConfiguration);
}

/** Consume the original native batch, never a reconstructed authority or a serialized batch. */
export async function runIssuedDeclaredCandidateTerminal(handle: unknown, raw: unknown, candidateIds: string[]) {
  const issued = handle && typeof handle === 'object' ? issuedProposals.get(handle) : undefined;
  check(issued);
  const config = captureDeclaredTerminalConfiguration(raw);
  check(Array.isArray(candidateIds) && candidateIds.length > 0 && candidateIds.length <= 8 &&
    new Set(candidateIds).size === candidateIds.length &&
    candidateIds.every(id => issued.batch.candidates.some(candidate => candidate.id === id)));
  const proposal = handle as { executionSHA256: string; definitionSHA256: string; inputsSHA256: string };
  const inputs = { method: 'candidate-terminal-issued@1', proposalExecutionSHA256: proposal.executionSHA256,
    proposalDefinitionSHA256: proposal.definitionSHA256, proposalInputsSHA256: proposal.inputsSHA256,
    templatePackSHA256: terminalDemoSHA256, indexPolicy: 'demo-empty-precursor-coverage@2',
    config, candidateIds: [...candidateIds] };
  const definition: TypedChainDefinition = {
    schemaVersion: 1, id: 'candidate-issued-terminal-demo',
    nodes: [{ id: 'terminal', operator: 'candidate-terminal-issued@1', parameters: {}, binding: { input: 'proposal' } }],
    outputs: ['terminal'], limits: { maxNodes: 1, concurrency: 1, timeoutMs: 10000, runTimeoutMs: 15000 },
  };
  const order = orderTypedChain(definition.nodes, definition.outputs, operators, (_node, name, port) => {
    check(name === 'proposal' && port === 'candidate-terminal-issued-selection@1');
  });
  const plan = freezeChain({ definition, inputs, order, definitionSHA256: await hash(definition), inputsSHA256: await hash(inputs) });
  const execution = await executePlannedChain(plan, async (_node, _parent, taskSignal) => {
    active(taskSignal);
    const pack = terminalDemo as unknown as TerminalTemplatePack;
    const terminal = new TerminalHypothesisAuthority([{ sha256: terminalDemoSHA256, kind: 'synthetic-fixture' }],
      { contracts: ownedCatalogueContracts, Fraction: undefined, hash: sha256Text });
    const admitted = await terminal.admit(pack);
    const species = pack.templates[0].choices[0].reactants.map(term => {
      check(term.kind === 'material'); return term.species;
    });
    const index = buildProducerIndex({ scope: { id: 'demo:empty-precursor-coverage', version: '2', coverage: 'partial',
      references: ['demo:authored-identity-graph'], limitations: ['No precursor producers or purchases are admitted.'],
      allowedSpeciesIds: species.map(item => item.speciesId), allowedProducerIds: [], allowedPurchaseIds: [] },
      species, producers: [], purchases: [] }, ownedCatalogueContracts, () => new RationalArithmetic(),
      { equipment: { status: 'unknown', reasons: ['No equipment admitted.'] }, reactionRecords: new Map(), molarMasses: [] });
    const indexSHA256 = await hash({ scope: index.scope, species, producers: [], purchases: [] });
    active(taskSignal);
    const result = await terminal.generate(issued.owner, issued.batch, admitted, index, {
      id: 'terminal:' + await hash(inputs), candidateIds: inputs.candidateIds, templateIds: [config.templateId],
      requiredForm: config.requiredForm, inventory: [], budget: config.budget,
    }, { now: () => performance.now(), yieldControl: async () => {
      active(taskSignal); await new Promise(resolve => setTimeout(resolve, 0)); active(taskSignal);
    }, signal: taskSignal });
    active(taskSignal);
    return { value: result, receipt: { ...inputs, indexSHA256, scientificQualification: false } };
  });
  const output = execution.outputs[0];
  if (output.status !== 'succeeded' || !output.artifact)
    throw Object.assign(new Error('Candidate terminal demonstration unavailable.'), { code: output.code ?? 'OPERATOR_FAILED' });
  return freezeChain({ terminal: output.artifact.value, receipt: output.receipt, executionSHA256: output.artifact.sha256,
    definitionSHA256: execution.definitionSHA256, inputsSHA256: execution.inputsSHA256 });
}
// Object identity is local to this native service instance. Serialized results,
// including exact copies of a result, never receive this capability.
type TerminalPlan = Readonly<{ definition: TypedChainDefinition; inputs: unknown; order: string[];
  definitionSHA256: string; inputsSHA256: string }>;
const issuedTerminalResults = new WeakMap<object, Readonly<{ plan: TerminalPlan; outcome: unknown }>>();
export function readIssuedCandidateTerminal(result: unknown) {
  const issued = result && typeof result === 'object' ? issuedTerminalResults.get(result) : undefined;
  check(issued);
  return issued;
}
export async function runDeclaredCandidateTerminal(raw: unknown, signal?: AbortSignal) {
  inspectJson(raw, { maxBytes: 8192, maxDepth: 8, maxNodes: 96 });
  const input = raw as { selection: unknown; templateId: string; requiredForm: 'powder' | 'film' | 'single-crystal' | 'dense-ceramic'; budget: TerminalBudget };
  check(input && Object.keys(input).length === 4 && ['selection','templateId','requiredForm','budget'].every(key => Object.hasOwn(input, key)) &&
    input.templateId === declaredTerminalDemo.templateId && ['powder','film','single-crystal','dense-ceramic'].includes(input.requiredForm) &&
    input.budget && Object.keys(input.budget).length === 6 &&
    ['maxAttempts','maxHypotheses','maxSiteVisits','maxBalanceOperations','maxRouteCalls','maxRouteTargets'].every(key => Object.hasOwn(input.budget, key)));
  const { request, selection } = selectRequest(input.selection, signal);
  const terminalInput = JSON.parse(JSON.stringify({ templateId: input.templateId, requiredForm: input.requiredForm, budget: input.budget })) as Pick<typeof input, 'templateId' | 'requiredForm' | 'budget'>;
  const definition: TypedChainDefinition = {
    schemaVersion: 1, id: 'candidate-source-terminal-demo',
    nodes: [{ id: 'terminal', operator: 'candidate-terminal-demo@1', parameters: {}, binding: { input: 'selection' } }],
    outputs: ['terminal'], limits: { maxNodes: 1, concurrency: 1, timeoutMs: 10000, runTimeoutMs: 15000 },
  };
  const order = orderTypedChain(definition.nodes, definition.outputs, operators, (_node, name, port) => {
    check(name === 'selection' && port === 'candidate-terminal-selection@1');
  });
  const plan = freezeChain({ definition, inputs: { request, ...terminalInput }, order,
    definitionSHA256: await hash(definition), inputsSHA256: await hash({ request, ...terminalInput }) });
  active(signal);
  const execution = await executePlannedChain(plan, async (_node, _parent, taskSignal) => {
    active(taskSignal);
    const owner = authority(), token = await owner.admit(selection.prototype, selection.policy);
    active(taskSignal);
    const batch = await owner.generate(token, { runId: request.runId, seed: request.seed, budget: request.budget }, { signal: taskSignal });
    active(taskSignal);
    const pack = terminalDemo as unknown as TerminalTemplatePack;
    const terminal = new TerminalHypothesisAuthority([{ sha256: terminalDemoSHA256, kind: 'synthetic-fixture' }],
      { contracts: ownedCatalogueContracts, Fraction: undefined, hash: sha256Text });
    const admitted = await terminal.admit(pack);
    active(taskSignal);
    const species = pack.templates[0].choices[0].reactants.map(term => {
      check(term.kind === 'material'); return term.species;
    });
    const index = buildProducerIndex({ scope: { id: 'demo:empty-precursor-coverage', version: '2', coverage: 'partial',
      references: ['demo:authored-identity-graph'], limitations: ['No precursor producers or purchases are admitted.'],
      allowedSpeciesIds: species.map(item => item.speciesId), allowedProducerIds: [], allowedPurchaseIds: [] },
      species, producers: [], purchases: [] }, ownedCatalogueContracts, () => new RationalArithmetic(),
      { equipment: { status: 'unknown', reasons: ['No equipment admitted.'] }, reactionRecords: new Map(), molarMasses: [] });
    active(taskSignal);
    const candidateIds = batch.candidates.map(candidate => candidate.id).sort().slice(0, 8);
    check(candidateIds.length > 0);
    const result = await terminal.generate(owner, batch, admitted, index, {
      id: 'terminal:' + await hash(request), candidateIds, templateIds: [terminalInput.templateId],
      requiredForm: terminalInput.requiredForm, inventory: [], budget: terminalInput.budget,
    }, { now: () => performance.now(), yieldControl: async () => {
      active(taskSignal); await new Promise(resolve => setTimeout(resolve, 0)); active(taskSignal);
    }, signal: taskSignal });
    active(taskSignal);
    return { value: result, receipt: { parentId: selection.parentId, policyId: selection.policyId,
      prototypeSHA256: token.prototypeSHA256, policySHA256: token.policySHA256, templatePackSHA256: admitted.sha256,
      templateKind: 'synthetic-fixture', candidateSelection: 'first-eight-by-id', excludedCandidates: batch.candidates.length - candidateIds.length,
      scientificQualification: false } };
  }, signal);
  const output = execution.outputs[0];
  if (signal?.aborted || output.status !== 'succeeded' || !output.artifact) {
    const failure = Object.assign(new Error('Candidate terminal demonstration unavailable.'),
      { code: signal?.aborted ? 'CANCELLED' : output.code ?? 'OPERATOR_FAILED' });
    const outcome = freezeChain({ kind: 'declared-candidate-terminal-failure' as const, version: 1 as const,
      trust: 'native-produced' as const, scientificQualification: false as const,
      settlement: signal?.aborted ? 'caller-cancelled' as const : 'executor-nonsuccess' as const, execution });
    issuedTerminalResults.set(failure, freezeChain({ plan, outcome }));
    throw failure;
  }
  const result = freezeChain({ kind: 'declared-candidate-terminal-demo' as const, version: 1, trust: 'native-produced' as const,
    scientificQualification: false as const, terminal: output.artifact.value, receipt: output.receipt,
    executionSHA256: output.artifact.sha256, definitionSHA256: execution.definitionSHA256, inputsSHA256: execution.inputsSHA256 });
  issuedTerminalResults.set(result, freezeChain({ plan, outcome: result }));
  return result;
}

/** Describe a reported KCl crystallization context for an original issued KCl hypothesis.
 * This does not admit a terminal template or establish that the candidate was synthesized.
 */
export function describeIssuedKclCrystallizationAnalog(handle: unknown, candidateId: string) {
  const issued = handle && typeof handle === 'object' ? issuedProposals.get(handle) : undefined;
  check(issued && typeof candidateId === 'string');
  const candidate = issued.batch.candidates.find(item => item.id === candidateId);
  check(candidate);
  const parent = candidate.generation.parent;
  const transforms = candidate.generation.transforms;
  const composition = candidate.composition.elements;
  check(parent.prototypeSHA256 === 'd63649967b2012e9da9b683ddbb6e5b0444ca960ca01587eebc0fe9b5cb8385a' &&
    parent.policySHA256 === '4100ac294f51dbb6f30f8fff7092a3a6f364b1a1bcb7934333c58f0cfbae7305' &&
    transforms.length === 1 && transforms[0].targetElement === 'K' &&
    transforms[0].sites.every(site => site.fromElement === 'Na') &&
    composition.length === 2 && composition.some(e => e.element === 'K' && e.amount === '1') &&
    composition.some(e => e.element === 'Cl' && e.amount === '1') &&
    candidate.geometryStatus === 'hypothetical_unrelaxed');
  return freezeChain({ kind: 'issued-kcl-crystallization-context' as const, status: 'conditional-analog-only' as const,
    candidateId, parent: { prototypeSHA256: parent.prototypeSHA256, policySHA256: parent.policySHA256 },
    geometryStatus: candidate.geometryStatus, source: kclAnalog.source, observation: kclAnalog.observation,
    limits: kclAnalog.limits, candidateAdmission: false, terminalTemplateAdmission: false,
    applicability: 'Nominal KCl composition only. The source does not establish the candidate lattice or a NaCl-to-KCl synthesis.' });
}
/** Issue through the existing bounded proposal authority before contextual inspection. */
export async function runDeclaredKclCrystallizationContext(raw: unknown, signal?: AbortSignal) {
  const { request } = selectRequest(raw, signal);
  check(request.parentId === 'JVASP-8555' && request.policyId === 'policy:JVASP-8555-Na-K');
  const proposal = await runDeclaredCandidateProposal(request, signal);
  active(signal);
  check(proposal.batch.candidates.length === 1);
  return describeIssuedKclCrystallizationAnalog(proposal, proposal.batch.candidates[0].id);
}
