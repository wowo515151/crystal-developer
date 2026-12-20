import source from '../../candidates/reference/jvasp-8555.json' with { type: 'json' };
import titaniumSource from '../../candidates/reference/jvasp-5.json' with { type: 'json' };
import { ProposalAuthority, proposalCanonical, type ProposalBatch, type ProposalRequest, type PrototypeBundle, type SelectionPolicy, type PrototypePin } from '../../candidates/src/proposals.ts';
import { ownedCatalogueContracts } from '../../projects/src/owned-project-contracts.ts';
import { inspectJson } from '../../contracts/src/json.ts';
import { executePlannedChain, freezeChain, orderTypedChain, type TypedChainDefinition } from './chain-executor.ts';
import { sha256Text } from './sha256.ts';
import { CandidateScreenAuthority, type ReferenceCollection, type ScopePin, type OxidationPolicy } from '../../candidates/src/screen.ts';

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
const operators = Object.freeze({
  'candidate-substitution@1': { input: 'candidate-selection@1', output: 'hypothetical-batch@1', kind: 'operator', method: 'ordered-whole-site-substitution-v1' },
  'candidate-generation-screen@1': { input: 'candidate-selection@1', output: 'candidate-scope-screen@1', kind: 'operator', method: 'native-issued-batch-scoped-screen-v1' },
});
const hash = (value: unknown) => sha256Text(proposalCanonical(value));
const active = (signal?: AbortSignal) => {
  if (signal?.aborted) throw Object.assign(new Error('Candidate request cancelled.'), { code: 'CANCELLED' });
};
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
  const execution = await executePlannedChain(plan, async (_node, _parent, taskSignal) => {
    active(taskSignal);
    const owner = authority();
    const token = await owner.admit(selection.prototype, selection.policy);
    active(taskSignal);
    const batch = await owner.generate(token, { runId: request.runId, seed: request.seed, budget: request.budget }, { signal: taskSignal });
    active(taskSignal);
    return { value: batch, receipt: { parentId: selection.parentId, policyId: selection.policyId,
      prototypeSHA256: token.prototypeSHA256, policySHA256: token.policySHA256, geometry: 'hypothetical-unrelaxed', scientificQualification: false } };
  }, signal);
  active(signal);
  const output = execution.outputs[0];
  if (output.status !== 'succeeded' || !output.artifact)
    throw Object.assign(new Error('Candidate execution unavailable.'), { code: output.code ?? 'OPERATOR_FAILED' });
  const batch = output.artifact.value as ProposalBatch;
  return freezeChain({ kind: 'declared-candidate-proposal' as const, version: 1, trust: 'native-produced' as const,
    scientificQualification: false as const, batch, executionSHA256: output.artifact.sha256,
    definitionSHA256: execution.definitionSHA256, inputsSHA256: execution.inputsSHA256 });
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
