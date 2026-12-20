import { canonical } from '../../imports/src/json.ts';
import { inspectJson } from '../../contracts/src/json.ts';
import { normalizeSpectrum } from '../../spectra/src/series.ts';
import { hcEVNm } from '../../spectra/src/constants.ts';
import { NativeSolarAuthority } from '../../solar/src/illumination.ts';
import { calculateReferencedSLME, type ReferencedSLMEScenario } from '../../solar/src/referenced-slme.ts';
import { sha256Text } from './sha256.ts';
import { executePlannedChain, freezeChain, orderTypedChain } from './chain-executor.ts';
import { validateUnsuccessfulChainNode } from './chain-outcome.ts';

const hash = (value: unknown) => sha256Text(canonical(value));
type Preset = 'complete' | 'missing-coverage' | 'context-mismatch';
const tokens = new WeakMap<object, Preset>();
const method = 'referenced-slme-screening@2';
const operators = { [method]: { input: 'synthetic-solar-bundle@1', output: 'slme-screening@2', kind: 'operator', method } };
function fail(): never { throw Object.assign(new Error('Unsupported synthetic SLME handoff'), { code: 'VALIDATION_FAILED' }); }
export function selectSyntheticSLME(name: Preset) {
  if (!['complete','missing-coverage','context-mismatch'].includes(name)) fail();
  const token = Object.freeze({ kind: 'synthetic-slme-selection' }); tokens.set(token, name); return token;
}
/** Pure code-owned declarations. No authority or illumination is issued here. */
async function declareBundle(preset: Preset) {
  // Code-owned synthetic data, adapted from the existing referenced-SLME fixture.
  const rightsText = '{"scope":"synthetic-referenced-slme-v2"}', rightsHash = await sha256Text(rightsText);
  const sourceHash = await hash({ fixture: 'synthetic-flat-irradiance', version: 1 });
  const policyHash = await hash({ fixture: 'synthetic-centre-linear', version: 1 });
  const zero = () => ({ numerator: '0', denominator: '1' });
  const data = { schema: 1, kind: 'lasp-am0-linear-centre-active-v1', scope: 'synthetic-fixture',
    source: { sha256: sourceHash, bytes: 10305808, rows: 199885, firstNm: 115.5, lastNm: 199999.5, stepNm: 1 },
    rights: { text: rightsText, sha256: rightsHash }, policySHA256: policyHash,
    fullReference: { interpolation: 'linear-in-vacuum-nm-centres', supportNm: [115.5,199999.5], powerWPerM2: 199884,
      powerDecimal: '199884.0', powerRational: { numerator:'199884', denominator:'1' }, uncertainty: null },
    active: { minimumGapEV: .5, cutoffNm: 2479.683968664005, cutoffRational: { numerator:'6621486190496429', denominator:'2670294390000' },
      originalKnots: 2365, samples: [...Array.from({length:2365},(_,i) => ({x:115.5+i,y:1,uncertainty:.125,sourceIndex:i as number|null})),
        {x:2479.683968664005,y:1,uncertainty:.125,sourceIndex:null}] },
    rounding: { method:'nearest-binary64-from-exact-rationals', axisMaxAbsErrorNm:{numerator:'1',denominator:'1000000000000'},
      irradianceMaxAbsErrorWPerM2PerNm:zero(), uncertaintyMaxAbsErrorWPerM2PerNm:zero(), fullPowerAbsErrorWPerM2:zero() },
    scientificAdmission:false, slmeValidated:false };
  const text = JSON.stringify(data), approval = { bundleSHA256: await sha256Text(text), sourceSHA256:sourceHash,
    rightsSHA256:rightsHash, policySHA256:policyHash, scope:'synthetic-fixture' as const };
  const alphaContent = { schemaVersion:1, id:'alpha:synthetic-referenced', quantity:'absorption' as const, axis:'eV' as const,
    wavelength:'vacuum' as const, unit:'1/m' as const,
    samples: [{x:preset === 'missing-coverage' ? 1.1 : 1,y:1e6},{x:hcEVNm/115.5,y:1e6}],
    interpolation:{kind:'linear' as const,maxGap:20}, context:{orientation:'synthetic scalar average',
      temperatureK:preset === 'context-mismatch' ? 301 : 300, collection:'not-applicable' as const, subGap:'as-sampled-no-extension' as const } };
  const alpha = { ...alphaContent, source:{id:'source:synthetic-alpha',version:'1',sha256:await hash(alphaContent),origin:'synthetic-fixture' as const} };
  const scenario: ReferencedSLMEScenario = { schemaVersion:2,id:'scenario:synthetic-referenced-slme',version:'1',fundamentalGapEV:1,
    directAllowedGapEV:1,thicknessM:5e-7,temperatureK:300,absorptionOrientation:'synthetic scalar average',
    opticalModel:'ideal-double-pass-screening',subGapPolicy:'cutoff-below-direct-allowed',thermalUpperEV:3 };
  return { text, alpha, scenario, approval };
}

/** Portable evidence is inspected without issuing illumination or execution authority. */
export async function inspectSyntheticSLME(raw: unknown) {
  inspectJson(raw, { maxBytes: 131072, maxDepth: 24, maxNodes: 8192, maxArrayLength: 1024, maxProperties: 64 });
  const r = JSON.parse(JSON.stringify(raw));
  const exact = (v: any, keys: string[]) => { if (!v || typeof v !== 'object' || Array.isArray(v) ||
    Object.keys(v).length !== keys.length || keys.some(k => !Object.hasOwn(v,k))) fail(); };
  exact(r,['schemaVersion','executionKind','definition','inputs','definitionSHA256','inputsSHA256','results','outputs']);
  if (r.schemaVersion !== 1 || r.executionKind !== 'native' || r.definitionSHA256 !== await hash(r.definition) ||
    r.inputsSHA256 !== await hash(r.inputs) || !Array.isArray(r.results) || r.results.length !== 1 ||
    canonical(r.outputs) !== canonical(r.results)) fail();
  const expectedDefinition = { schemaVersion:1,id:'syntheticSLME',nodes:[{id:'screen',operator:method,parameters:{},binding:{input:'bundle'}}],
    outputs:['screen'],limits:{maxNodes:1,concurrency:1,timeoutMs:30000,runTimeoutMs:45000} };
  if (canonical(r.definition) !== canonical(expectedDefinition)) fail();
  exact(r.inputs,['bundle']);
  const input = r.inputs.bundle;
  exact(input,['preset','alpha','scenario','illumination']);
  if (!['complete','missing-coverage','context-mismatch'].includes(input.preset)) fail();
  const declaration = await declareBundle(input.preset);
  if (canonical(input) !== canonical({ preset:input.preset, alpha:declaration.alpha,
    scenario:declaration.scenario, illumination:declaration.approval })) fail();
  const { source, ...alphaContent } = input.alpha;
  if (source.origin !== 'synthetic-fixture' || source.sha256 !== await hash(alphaContent)) fail();
  const node = r.results[0];
  if (node.id !== 'screen') fail();
  if (node.status === 'succeeded') {
    exact(node,['id','status','artifact','receipt']); exact(node.artifact,['sha256','value']);
    const value = node.artifact.value;
    if (node.artifact.sha256 !== await hash(value) || canonical(node.receipt) !== canonical({method,
      inputSHA256:await hash(input),outputSHA256:node.artifact.sha256,scope:'synthetic-fixture-only',scientificAdmission:false}) ||
      canonical(value.scenario) !== canonical(input.scenario) ||
      ['bundleSHA256','sourceSHA256','rightsSHA256','policySHA256','scope'].some(key => value.illumination[key] !== input.illumination[key]) ||
      canonical(value.absorptionSource) !== canonical(source) || value.scientificAdmission !== false ||
      value.achievedDeviceEfficiency !== false || value.slmeValidated !== false ||
      value.infiniteBandEquivalent !== false || value.publicAvailability !== 'unavailable') fail();
    const expectedStatus = input.preset === 'complete' ? 'calculated-reference-screening' : 'unknown';
    if (value.status !== expectedStatus || input.preset !== 'complete' && value.efficiencyFractionFiniteEstimate !== null ||
      input.preset === 'missing-coverage' && (value.reason !== 'OUTSIDE_COVERAGE' || value.component !== 'absorption-solar') ||
      input.preset === 'context-mismatch' && (value.reason !== 'ABSORPTION_CONTEXT_MISMATCH' || value.component !== 'context')) fail();
  } else {
    validateUnsuccessfulChainNode(node);
  }
  return freezeChain({ trust:'integrity-checked-untrusted' as const, result:r });
}

/** One native handoff. Source-local synthetic spectra confer no material or model admission. */
export async function runSyntheticSLME(token: object, signal?: AbortSignal) {
  const preset = token && tokens.get(token); if (!preset) fail();
  const b = await declareBundle(preset), authority = new NativeSolarAuthority([b.approval], sha256Text);
  const illumination = await authority.admit(b.text);
  const input = { preset, alpha:b.alpha, scenario:b.scenario, illumination:b.approval };
  const definition = { schemaVersion:1 as const,id:'syntheticSLME', nodes:[{id:'screen',operator:method,parameters:{},binding:{input:'bundle'}}],
    outputs:['screen'],limits:{maxNodes:1,concurrency:1,timeoutMs:30000,runTimeoutMs:45000} };
  const order = orderTypedChain(definition.nodes, definition.outputs, operators, (_node,key,port) => {
    if (key !== 'bundle' || port !== 'synthetic-solar-bundle@1') fail();
  });
  const plan = freezeChain({definition, inputs:{bundle:input}, order, definitionSHA256:await hash(definition), inputsSHA256:await hash({bundle:input})});
  return executePlannedChain(plan, async () => {
    const value = calculateReferencedSLME(authority,illumination,normalizeSpectrum(b.alpha),b.scenario);
    return { value, receipt:{method,inputSHA256:await hash(input),outputSHA256:await hash(value),
      scope:'synthetic-fixture-only',scientificAdmission:false} };
  }, signal);
}
