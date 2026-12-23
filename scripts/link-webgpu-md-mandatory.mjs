// Fixed GitHub-hosted packaging of the reviewed upstream modules, not a runtime loader.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { stripTypeScriptTypes } from 'node:module';
import path from 'node:path';

const check=(v,c)=>{if(!v) throw Error(c);};
const sha=b=>createHash('sha256').update(b).digest('hex');
const pinBytes=readFileSync('solver-pipeline/webgpu-md-runtime/source-pin.json');
check(sha(pinBytes)==='44d39937ec2cb1d5560829538d4323504cdee2c6104877c7b1692d0c96c1bfad','PIN');
const selected=process.env.WEBGPU_MD_SELECTED_ONLY==='true';
check(process.env.GITHUB_ACTIONS==='true' && process.env.RUNNER_ENVIRONMENT==='github-hosted' &&
  process.env.GITHUB_REPOSITORY==='wowo515151/crystal-developer' && process.env.GITHUB_SHA===process.env.EXPECTED_SHA &&
  (selected?/^[1-9][0-9]*$/.test(process.env.GITHUB_RUN_ATTEMPT??''):process.env.GITHUB_RUN_ATTEMPT==='1') && process.env.HOSTED_EXECUTION_AUTHORIZED==='true' &&
  /^[0-9]+$/.test(process.env.GITHUB_RUN_ID??'') && process.version==='v24.22.3','HOST');
const root=path.join(process.env.RUNNER_TEMP,'webgpu-md-private-'+process.env.GITHUB_RUN_ID+(selected?'-'+process.env.GITHUB_RUN_ATTEMPT+'-selected':''));
const pin=JSON.parse(pinBytes);
if(process.env.WEBGPU_MD_STEP_CANDIDATE==='true'){
  const extraBytes=readFileSync('solver-pipeline/webgpu-md-runtime/step-pins.json');
  check(sha(extraBytes)==='9c3312b14846795f0fa9119ed993b46b8bd8c09d17351609fee9f12e921be2de','STEP_PIN');
  const extra=JSON.parse(extraBytes); check(extra.sourceCommit===pin.commit && extra.files.length===3,'STEP_PIN');
  pin.files.push(...extra.files);
}
const stage=JSON.parse(readFileSync(path.join(root,'stage-report.json')));
check(stage.sourceCommit===pin.commit && stage.sourceTree===pin.tree && stage.three.integrity===pin.three.integrity &&
  stage.files.length===pin.files.length,'STAGE');
const members=new Map(pin.files.map(x=>[x.name,x]));
const site=path.join(root,'site'), outBase='assets/solvers/webgpu-md-f18e180488b6';
const outputs=new Map(), visiting=new Set();
function emit(name,data) {
  const b=Buffer.isBuffer(data)?data:Buffer.from(data);
  check(!outputs.has(name),'DUPLICATE_OUTPUT');
  const dest=path.join(site,name); mkdirSync(path.dirname(dest),{recursive:true}); writeFileSync(dest,b);
  outputs.set(name,{name,bytes:b.length,sha256:sha(b)});
}
function linkedName(name) {return name.endsWith('.ts')?name.slice(0,-3)+'.mjs':name+'.mjs';}
function rel(from,to) {const p=path.posix.relative(path.posix.dirname(from),to);return p.startsWith('.')?p:'./'+p;}
function load(name) {
  const item=members.get(name); check(item,'UNPINNED_IMPORT');
  const b=readFileSync(path.join(root,'upstream',name));
  check(b.length===item.bytes && sha(b)===item.sha256,'SOURCE_IDENTITY'); return b.toString('utf8');
}
const linked=new Set();
function link(name) {
  if(linked.has(name)||visiting.has(name)) return;
  visiting.add(name);
  const original=load(name), output=linkedName(name);
  let text;
  if(name.endsWith('.wgsl')) text='export default '+JSON.stringify(original)+';\n';
  else {
    check(name.endsWith('.ts'),'IMPORT_KIND');
    text=stripTypeScriptTypes(original,{mode:'strip'});
    check(!/\b(?:import\s*\(|require\s*\(|eval\s*\(|new\s+Function\s*\()/u.test(text),'DYNAMIC_CODE');
    text=text.replace(/(\b(?:from\s*|import\s*))(['"])([^'"\r\n]+)\2/gu,(_,prefix,quote,spec)=>{
      if(spec==='three') return prefix+quote+rel(output,'three-core.mjs')+quote;
      check(spec.startsWith('.'),'EXTERNAL_IMPORT');
      const base=path.posix.normalize(path.posix.join(path.posix.dirname(name),spec.replace(/\?raw$/u,'')));
      const target=[base,base+'.ts'].find(x=>members.has(x));
      check(target && (target.endsWith('.ts')||target.endsWith('.wgsl')),'IMPORT_CLOSURE');
      link(target);
      return prefix+quote+rel(output,linkedName(target))+quote;
    });
  }
  emit(outBase+'/linked/'+output,text);
  visiting.delete(name); linked.add(name);
}
// Static route by default; the isolated step candidate adds only its pinned integrator.
for(const name of ['src/compute/WebGPUContext.ts','src/compute/NeighborList.ts','src/core/SimulationState.ts',
  'src/core/SimulationBox.ts','src/pair-styles/PairLJCut.ts']) link(name);
if(process.env.WEBGPU_MD_STEP_CANDIDATE==='true') link('src/integrators/VelocityVerlet.ts');
const three=readFileSync(path.join(root,'three/build/three.core.js'));
const license=readFileSync(path.join(root,'three/LICENSE'));
check(sha(three)===stage.three.members['package/build/three.core.js'].sha256 &&
  sha(license)===stage.three.members['package/LICENSE'].sha256 &&
  !/^\s*(?:import\s+(?:[\w{$*]|['"])|export\s+(?:\{[^}]*\}|\*)\s+from\s*['"])/mu.test(three.toString('utf8')),'THREE_IDENTITY');
emit(outBase+'/linked/three-core.mjs',three);
emit(outBase+'/THREE-LICENSE.txt',license);
emit(outBase+'/WEBGPU-MD-LICENSE.txt',load('LICENSE'));
emit(outBase+'/runtime.mjs',readFileSync('solver-pipeline/webgpu-md-runtime/entry.mjs'));
emit(outBase+'/contract.mjs',readFileSync('dataviewer/solvers/adapters/webgpu-md-lj-contract.mjs'));
if(process.env.WEBGPU_MD_STEP_CANDIDATE==='true') emit(outBase+'/runtime-step.mjs',readFileSync('solver-pipeline/webgpu-md-runtime/step-entry.mjs'));
if(!selected) {
const registryBytes=readFileSync('solver-pipeline/webgpu-md-runtime/mandatory-registry-profile.json');
check(sha(registryBytes)==='f2b685852b35f6033d557174edec45f9ceb29b4c72c7fcd361fcb53ee9c9a8ab','REGISTRY_PIN');
const registry=JSON.parse(registryBytes);
check(registry.schema===1 && registry.files.length===65,'REGISTRY_PROFILE');
for(const f of registry.files) {
  check(/^dataviewer\/solvers\/[A-Za-z0-9_./-]+\.(?:mjs|js)$/.test(f.path) && !f.path.split('/').includes('..'),'REGISTRY_PATH');
  const b=readFileSync(f.path);check(b.length===f.bytes && sha(b)===f.sha256,'REGISTRY_IDENTITY');emit(f.path,b);
}
emit('solver-pipeline/webgpu-md-runtime/probe-page.mjs',readFileSync('solver-pipeline/webgpu-md-runtime/probe-page.mjs'));
emit('solver-pipeline/webgpu-md-runtime/fixture-coverage.mjs',readFileSync('solver-pipeline/webgpu-md-runtime/fixture-coverage.mjs'));
}
const manifest={schema:1,sourceCommit:pin.commit,sourceTree:pin.tree,threeVersion:pin.three.version,
  threeIntegrity:pin.three.integrity,files:[...outputs.values()].sort((a,b)=>a.name.localeCompare(b.name,'en'))};
writeFileSync(path.join(root,'site-manifest.json'),JSON.stringify(manifest));
console.log(JSON.stringify({stage:'linked',modules:linked.size,files:outputs.size,manifestSHA256:sha(JSON.stringify(manifest))}));
