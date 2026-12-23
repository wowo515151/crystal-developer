import { inspectJson } from '../../contracts/src/json.ts';
import { canonical } from '../../imports/src/json.ts';
import { createOwnedProjectStore, ownedProjectSchemaPins } from '../../projects/src/owned-project-contracts.ts';
import { MemoryProjectBackend, type ProjectDocument } from '../../projects/src/store.ts';
import { sealResearchPackage, validateResearchPackageJSON, type ResearchPackageDraft } from '../../projects/src/research-package.ts';
import { inspectImportedResearchPackageDependencies } from '../../projects/src/research-package-dependencies.ts';
import { planGpuJsMatmulChain } from './gpujs-matmul-study.ts';
import { sha256Text } from './sha256.ts';

const projectId = 'gpujs-matmul-study';
const runtime = Object.freeze({ engine: 'GPU.js', version: '2.24.1',
  commit: '95c1d6922e8f14f1a9693193c9efe69cfd58dd48', backend: 'webgpu',
  reference: 'f32-input-dot-product', referencePolicy: '1e-6+gamma(2n)*sumAbs' });
const hash = (v: unknown) => sha256Text(canonical(v));
const services = { hash: sha256Text, timestamp: () => new Date().toISOString() };
const storeForMemory = () => createOwnedProjectStore(new MemoryProjectBackend(), services);
function check(value: unknown): asserts value {
  if (!value) throw Object.assign(Error('Invalid GPU study evidence.'), { code: 'VALIDATION_FAILED' });
}
function exact(value: any, keys: string[]) {
  check(value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === keys.length &&
    keys.every(key => Object.hasOwn(value, key)));
}
function snapshot(value: unknown): any {
  inspectJson(value, { maxBytes: 65536, maxDepth: 16, maxNodes: 2048, maxArrayLength: 8, maxProperties: 32 });
  return JSON.parse(JSON.stringify(value));
}

// Validate recorded bindings only. This never starts a worker or authenticates the producer.
async function validateResult(raw: unknown) {
  const r = snapshot(raw);
  exact(r, ['schemaVersion','executionKind','definition','inputs','definitionSHA256','inputsSHA256','results','outputs']);
  exact(r.inputs, ['matrices']);
  const plan = await planGpuJsMatmulChain(r.inputs.matrices);
  check(r.schemaVersion === 1 && r.executionKind === 'native' && canonical(r.definition) === canonical(plan.definition) &&
    canonical(r.inputs) === canonical(plan.inputs) && r.definitionSHA256 === plan.definitionSHA256 &&
    r.inputsSHA256 === plan.inputsSHA256 && Array.isArray(r.results) && r.results.length === 1 &&
    canonical(r.outputs) === canonical(r.results));
  const node = r.results[0];
  check(node?.id === 'product');
  if (node.status === 'succeeded') {
    exact(node, ['id','status','artifact','receipt']); exact(node.artifact, ['sha256','value']);
    const v = node.artifact.value, n = plan.inputs.matrices.a.length;
    exact(v, ['kind','dimension','shape','units','cells','provenance']);
    check(v.kind === 'bounded-matrix-product@1' && v.dimension === n && canonical(v.shape) === canonical([n,n]) &&
      v.units === 'dimensionless' && Array.isArray(v.cells) && v.cells.length === n && v.cells.every((row: unknown) =>
        Array.isArray(row) && row.length === n && row.every(x => Number.isFinite(x) && Math.abs(x) <= 2048)) &&
      node.artifact.sha256 === await hash(v));
    const p = v.provenance;
    exact(p, ['engine','version','commit','backend','cleanup','size','dispatches','submissions','readbacks','reference','referencePolicy','maxReferenceError']);
    check(p.engine === runtime.engine && p.version === runtime.version && p.commit === runtime.commit && p.backend === runtime.backend &&
      p.cleanup === 'completed' && p.size === n && p.reference === runtime.reference && p.referencePolicy === runtime.referencePolicy &&
      [p.dispatches,p.submissions,p.readbacks].every(x => Number.isSafeInteger(x) && x > 0) &&
      Number.isFinite(p.maxReferenceError) && p.maxReferenceError >= 0);
    check(canonical(node.receipt) === canonical({method:'gpujs-webgpu-matmul@1',inputSHA256:plan.inputsSHA256,
      backend:'webgpu',reference:'f32-input-dot-product',scope:'bounded-dimensionless-matrix-product'}));
  } else {
    exact(node, ['id','status','code']);
    const codes: Record<string, string[]> = { cancelled:['CANCELLED'], 'timed-out':['TIMED_OUT'],
      failed:['GPUJS_UNAVAILABLE','GPUJS_INPUT','GPUJS_RUNTIME','GPUJS_FALLBACK','GPUJS_RESULT','GPUJS_REFERENCE',
        'GPUJS_COMPUTE','GPUJS_CLEANUP','OPERATOR_FAILED','RESOURCE_LIMIT','DEPENDENCY_UNAVAILABLE'] };
    check(codes[node.status]?.includes(node.code));
  }
  return r;
}

export async function exportGpuJsMatmulProject(raw: unknown) {
  const result = await validateResult(raw), source = canonical(result.inputs.matrices);
  const inputs = { definition: result.definition, definitionSHA256: result.definitionSHA256, inputsSHA256: result.inputsSHA256 };
  const body = { kind: 'gpujs-matmul-result@1', runtimeDeclaration: runtime, result };
  const doc: ProjectDocument = { source: { documentId: 'gpujs-matrices', revision: 1, source, hash: await sha256Text(source) },
    input: { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1.0.0', schemaHash: ownedProjectSchemaPins.JsonRecord,
      inputs, hash: await sha256Text(JSON.stringify(inputs)) }, packs: [], priceOverrides: {}, preferences: {},
    authoredRecords: [{ ...body, sha256: await hash(body) }] };
  const store = storeForMemory();
  await store.create(projectId, 'Bounded GPU matrix product', doc);
  const project = await store.export(projectId);
  await inspectGpuJsMatmulProject(project);
  return project;
}

export async function inspectGpuJsMatmulProject(project: string) {
  const store = storeForMemory();
  let result: any;
  await store.import(project, projectId, async envelope => {
    check(envelope.id === projectId && envelope.revision === 1 && envelope.revisions.length === 1 && envelope.runs.length === 0);
    const doc = envelope.revisions[0].document;
    check(doc.packs.length === 0 && !Object.keys(doc.priceOverrides).length && !Object.keys(doc.preferences).length && doc.authoredRecords.length === 1);
    const record: any = doc.authoredRecords[0];
    exact(record, ['kind','runtimeDeclaration','result','sha256']);
    check(record.kind === 'gpujs-matmul-result@1' && canonical(record.runtimeDeclaration) === canonical(runtime));
    result = await validateResult(record.result);
    check(record.sha256 === await hash({kind:record.kind,runtimeDeclaration:record.runtimeDeclaration,result}));
    const inputs = {definition:result.definition,definitionSHA256:result.definitionSHA256,inputsSHA256:result.inputsSHA256};
    check(doc.source.documentId === 'gpujs-matrices' && doc.source.revision === 1 && doc.source.source === canonical(result.inputs.matrices) &&
      doc.input.revision === 1 && doc.input.schemaId === 'urn:crystal:v1:JsonRecord' && doc.input.schemaVersion === '1.0.0' &&
      doc.input.schemaHash === ownedProjectSchemaPins.JsonRecord && canonical(doc.input.inputs) === canonical(inputs));
  });
  check(result);
  return { trust: 'integrity-checked-untrusted' as const, executionAuthority: false as const, result };
}

async function packageDraft(project: string, result: any, createdAt: string): Promise<ResearchPackageDraft> {
  const matrices = result.inputs.matrices, node = result.outputs[0];
  const entries: ResearchPackageDraft['entries'] = [
    {id:'source',kind:'source',path:'source.json',required:true,availability:'included',data:matrices},
    {id:'inputs',kind:'inputs',path:'inputs.json',required:true,availability:'included',data:{definition:result.definition,
      definitionSHA256:result.definitionSHA256,inputsSHA256:result.inputsSHA256}},
    {id:'events',kind:'events',path:'events.json',required:true,availability:'included',data:{id:node.id,status:node.status}},
    {id:'entry:native-project',kind:'evidence',path:'project.json',required:true,availability:'included',data:project},
    {id:'matrix-data',kind:'dependency',dependencyKind:'data',path:'dependencies/matrices.json',required:true,availability:'included',data:matrices}
  ];
  const dependencies: ResearchPackageDraft['dependencies'] = [
    {kind:'data',id:'gpujs-matrices',version:'1',availability:'included',entryId:'matrix-data'},
    {kind:'license',id:'gpujs-runtime-license',version:'2.24.1',availability:'unavailable',unavailableReason:'not-retained',rightsStatus:'unresolved'}
  ];
  if (node.status === 'succeeded') {
    const value = node.artifact.value, sha256 = await hash(value), bytes = new TextEncoder().encode(canonical(value)).length;
    entries.push({id:'product',kind:'artifact-data',path:'product.json',required:true,availability:'reference-only',
      reference:{dependencyKind:'data',id:'gpujs-product',version:'1',sha256,bytes}});
    dependencies.push({kind:'data',id:'gpujs-product',version:'1',availability:'reference-only',sha256,bytes});
  }
  return {packageId:'gpujs-matmul-package',createdAt,producer:{id:'gpujs-matmul',version:'1'},
    completeness:{requestedState:'incomplete',dependencyInventory:'incomplete',reasons:['RUNTIME_AND_LICENSE_NOT_EMBEDDED']},
    replayCompatibility:{state:'requires-dependencies'},entries,dependencies};
}

export async function exportGpuJsMatmulResearchPackage(project: string) {
  const { result } = await inspectGpuJsMatmulProject(project);
  return sealResearchPackage(await packageDraft(project, result, services.timestamp()), sha256Text);
}

/** Reopen as inert data. No dependency is fetched and no runtime or native handle is issued. */
export async function reopenGpuJsMatmulResearchPackage(text: string) {
  const { manifest } = await validateResearchPackageJSON(text, sha256Text);
  const entry = manifest.entries.find(e => e.id === 'entry:native-project');
  check(entry?.availability === 'included' && typeof entry.data === 'string');
  const opened = await inspectGpuJsMatmulProject(entry.data);
  const expected = await sealResearchPackage(await packageDraft(entry.data, opened.result, manifest.createdAt), sha256Text);
  check(canonical(expected.manifest) === canonical(manifest));
  return { ...opened, dependencies: manifest.dependencies, missingDependencies: inspectImportedResearchPackageDependencies(manifest) };
}
