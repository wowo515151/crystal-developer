import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';

const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const MAX_FILE_BYTES=64*1024*1024;
const GENERATED_OUTPUTS=[
  'packages/contracts/generated/dtos.d.ts',
  'packages/contracts/generated/validators.mjs',
  'packages/contracts/generated/validators.d.mts',
  'packages/sdk/generated/crystal.d.ts'
];
const GENERATED_TOOLS={ajv:'8.20.0','json-schema-to-typescript':'16.0.0',vite:'8.4.0'};
const ACTIVE_APP_PATHS=[
  'apps/web/owned-workbench/entry.mjs','apps/web/owned-workbench/index.html',
  'apps/web/owned-workbench/absorber-comparison-view.mjs','apps/web/owned-workbench/absorber-comparison-example.mjs',
  'packages/sdk/src/absorber-comparison.mjs','packages/sdk/src/absorber-comparison-agent.mjs',
  'packages/sdk/src/absorber-study.mjs'
];
const ACTIVE_PROFILES=[
  {name:'serving',path:'solver-pipeline/hosted-owned-serving/profile.json',workflow:'.github/workflows/owned-workbench-serving.yml'},
  {name:'boot',path:'solver-pipeline/hosted-owned-boot/profile.json',workflow:'.github/workflows/owned-workbench-boot.yml'}
];
function safeRelative(file){return typeof file==='string'&&file.length>0&&!file.includes('\\')&&!/[\0-\x1f\x7f]/.test(file)&&!path.posix.isAbsolute(file)&&
  file.split('/').every(part=>part&&part!=='.'&&part!=='..');}
export function inspectFile(rootInput,file){
  if(!safeRelative(file))return {path:file,state:'rejected',code:'UNSAFE_PATH'};
  let root;
  try{root=realpathSync(rootInput);}catch{return {path:file,state:'unavailable',code:'ROOT_UNAVAILABLE'};}
  const target=path.resolve(root,...file.split('/'));
  if(!target.startsWith(root+path.sep))return {path:file,state:'rejected',code:'PATH_ESCAPE'};
  try{
    let cursor=root;
    for(const part of file.split('/').slice(0,-1)){
      cursor=path.join(cursor,part);const parent=lstatSync(cursor);
      if(parent.isSymbolicLink()||!parent.isDirectory())return {path:file,state:'rejected',code:'UNSAFE_PARENT'};
    }
    const stat=lstatSync(target);
    if(stat.isSymbolicLink()||!stat.isFile())return {path:file,state:'rejected',code:'NOT_REGULAR_FILE'};
    if(stat.size>MAX_FILE_BYTES)return {path:file,state:'rejected',code:'FILE_LIMIT'};
    const bytes=readFileSync(target);
    return {path:file,state:'present',bytes:bytes.length,sha256:hash(bytes),text:bytes.toString('utf8')};
  }catch(error){return {path:file,state:error?.code==='ENOENT'||error?.code==='ENOTDIR'?'missing':'unavailable',
    code:typeof error?.code==='string'?error.code:'READ_FAILED'};}
}
const publicFile=value=>{const {text,...publicValue}=value;return publicValue;};

/** Inspect generated contract metadata and outputs as bytes; this helper never imports output code. */
export function inspectGeneratedClosure(root){
  const manifestPath='packages/contracts/generated/manifest.json',observed=inspectFile(root,manifestPath);
  const result={state:'unverified',manifest:publicFile(observed),generator:null,inputCount:0,inputs:[],outputs:[]};
  if(observed.state!=='present'){result.state=observed.state==='missing'?'missing':'rejected';
    result.outputs=GENERATED_OUTPUTS.map(file=>({path:file,state:'not-checked',expectedSHA256:null}));return result;}
  let manifest;
  try{manifest=JSON.parse(observed.text);}catch{result.state='malformed';result.code='MANIFEST_JSON_INVALID';
    result.outputs=GENERATED_OUTPUTS.map(file=>({path:file,state:'not-checked',expectedSHA256:null}));return result;}
  result.manifest={...publicFile(observed),generatorVersion:manifest.generatorVersion,protocolVersion:manifest.protocolVersion,
    schemaVersion:manifest.schemaVersion,tools:manifest.tools};
  const toolsValid=Object.entries(GENERATED_TOOLS).every(([name,version])=>manifest.tools?.[name]===version);
  if(manifest.schemaVersion!==1||manifest.protocolVersion!==1||manifest.generatorVersion!==1||!toolsValid||
    !manifest.sourceHashes||typeof manifest.sourceHashes!=='object'||Array.isArray(manifest.sourceHashes)||
    !manifest.outputHashes||typeof manifest.outputHashes!=='object'||Array.isArray(manifest.outputHashes)){
    result.state='rejected';result.code='MANIFEST_IDENTITY_INVALID';
    result.outputs=GENERATED_OUTPUTS.map(file=>({path:file,state:'not-checked',expectedSHA256:null}));return result;
  }
  const declaredOutputs=Object.keys(manifest.outputHashes).sort(),expectedOutputs=[...GENERATED_OUTPUTS].sort();
  const outputsExact=declaredOutputs.length===expectedOutputs.length&&declaredOutputs.every((file,index)=>file===expectedOutputs[index]);
  const sourceEntries=Object.entries(manifest.sourceHashes).sort(([a],[b])=>a.localeCompare(b,'en'));
  result.inputCount=sourceEntries.length;
  result.inputs=sourceEntries.map(([file,expectedSHA256])=>{
    if(!/^[a-f0-9]{64}$/.test(expectedSHA256))return {path:file,state:'rejected',code:'INVALID_EXPECTED_HASH'};
    const actual=inspectFile(root,file);
    return {...publicFile(actual),expectedSHA256,...(actual.state==='present'?{matches:actual.sha256===expectedSHA256}:{matches:false})};
  });
  const generator=result.inputs.find(item=>item.path==='scripts/generate-contracts.mjs');
  result.generator=generator?{path:generator.path,state:generator.state,expectedSHA256:generator.expectedSHA256,
    actualSHA256:generator.sha256??null,matches:generator.matches??false}: {path:'scripts/generate-contracts.mjs',state:'missing-from-manifest'};
  result.outputs=GENERATED_OUTPUTS.map(file=>{
    const expectedSHA256=manifest.outputHashes[file];
    if(!/^[a-f0-9]{64}$/.test(expectedSHA256??''))return {path:file,state:'rejected',expectedSHA256:null,code:'OUTPUT_IDENTITY_MISSING'};
    const actual=inspectFile(root,file);
    return {...publicFile(actual),expectedSHA256,...(actual.state==='present'?{matches:actual.sha256===expectedSHA256}:{matches:false})};
  });
  const inputsValid=result.inputs.length>0&&result.inputs.every(item=>item.state==='present'&&item.matches===true);
  const outputsValid=result.outputs.length===GENERATED_OUTPUTS.length&&result.outputs.every(item=>item.state==='present'&&item.matches===true);
  result.state=outputsExact&&generator?.matches===true&&inputsValid&&outputsValid?'verified':
    result.outputs.some(item=>item.state==='missing')?'missing':'rejected';
  if(!outputsExact)result.code='OUTPUT_SET_MISMATCH';
  else if(!inputsValid)result.code='GENERATED_INPUT_IDENTITY_MISMATCH';
  else if(result.outputs.some(item=>item.state==='missing'))result.code='GENERATED_OUTPUTS_MISSING';
  else if(!outputsValid)result.code='GENERATED_OUTPUT_IDENTITY_MISMATCH';
  return result;
}

/** Bind the actual workbench consumer to its manifest and both active profile/workflow pins, without building it. */
export function inspectActiveWorkbenchClosure(root){
  const paths=[...new Set([...ACTIVE_APP_PATHS,'tests/absorber-comparison-view.test.mjs',
    'scripts/check-photovoltaic-comparison.mjs','.github/workflows/photovoltaic-comparison.yml',
    'scripts/owned-workbench-manifest.json','scripts/build-owned-workbench.mjs','scripts/verify-owned-workbench-build.mjs',
    'scripts/verify-owned-workbench-serving.mjs','scripts/verify-owned-workbench-boot.mjs',
    ...ACTIVE_PROFILES.flatMap(item=>[item.path,item.workflow])])];
  const files=Object.fromEntries(paths.map(file=>[file,inspectFile(root,file)]));
  const failures=[];
  for(const [file,item] of Object.entries(files))if(item.state!=='present')failures.push({path:file,code:item.code??item.state});
  const text=file=>files[file]?.text??'';
  let manifest=null;
  try{manifest=JSON.parse(text('scripts/owned-workbench-manifest.json'));}catch{failures.push({path:'scripts/owned-workbench-manifest.json',code:'MANIFEST_JSON_INVALID'});}
  const manifestEntries=new Map();
  if(manifest){
    if(manifest.entry?.path)manifestEntries.set(manifest.entry.path,manifest.entry.sha256);
    if(manifest.html?.path)manifestEntries.set(manifest.html.path,manifest.html.sha256);
    if(!Array.isArray(manifest.modules))failures.push({path:'scripts/owned-workbench-manifest.json',code:'MANIFEST_MODULES_INVALID'});
    else for(const item of manifest.modules)if(item&&typeof item.path==='string')manifestEntries.set(item.path,item.sha256);
  }
  const manifestPins=ACTIVE_APP_PATHS.map(file=>{
    const actual=files[file],expectedSHA256=manifestEntries.get(file)??null;
    const matches=actual?.state==='present'&&expectedSHA256===actual.sha256;
    if(!matches)failures.push({path:file,code:'OWNED_MANIFEST_PIN_MISMATCH'});
    return {path:file,expectedSHA256,actualSHA256:actual?.sha256??null,matches};
  });
  const profileResults=ACTIVE_PROFILES.map(item=>{
    let profile;
    try{profile=JSON.parse(text(item.path));}catch{failures.push({path:item.path,code:'PROFILE_JSON_INVALID'});return {name:item.name,path:item.path,state:'rejected'};}
    const actualProfile=files[item.path],profileSHA256=actualProfile?.sha256??null;
    const requiredPaths=[...ACTIVE_APP_PATHS,'scripts/owned-workbench-manifest.json','scripts/build-owned-workbench.mjs',
      'scripts/verify-owned-workbench-build.mjs',`scripts/verify-owned-workbench-${item.name}.mjs`];
    const pins=requiredPaths.map(file=>{
      const entry=Array.isArray(profile.files)?profile.files.find(row=>row.path===file):undefined,actual=files[file];
      const matches=Boolean(entry&&actual?.state==='present'&&entry.sha256===actual.sha256);
      if(!matches)failures.push({path:item.path,consumerPath:file,code:'ACTIVE_PROFILE_PIN_MISMATCH'});
      return {path:file,expectedSHA256:entry?.sha256??null,actualSHA256:actual?.sha256??null,matches};
    });
    const workflow=text(item.workflow),profileHashLines=[...workflow.matchAll(/sha256sum\s+"\$profile"[^\n]*?==\s*'([a-f0-9]{64})'/g)].map(match=>match[1]);
    const envHashLines=[...workflow.matchAll(/EXPECTED_PROFILE_SHA256:\s*([a-f0-9]{64})/g)].map(match=>match[1]);
    const workflowBound=profileHashLines.length===1&&envHashLines.length===1&&profileHashLines[0]===profileSHA256&&
      envHashLines[0]===profileSHA256&&workflow.includes(item.path)&&
      workflow.includes(`--experimental-strip-types scripts/verify-owned-workbench-${item.name}.mjs`);
    if(!workflowBound)failures.push({path:item.workflow,code:'ACTIVE_WORKFLOW_PROFILE_PIN_MISMATCH'});
    return {name:item.name,path:item.path,profileSHA256,activeBuildVariants:profile.activeBuildVariants??null,
      state:pins.every(pin=>pin.matches)&&workflowBound?'verified':'rejected',scope:'static source/profile/workflow binding; no build, server or browser ran',pins,
      workflow:{path:item.workflow,profileSHA256Literal:profileHashLines.includes(profileSHA256),
        workflowReferencesProfile:workflow.includes(item.path)}};
  });
  const entry=text('apps/web/owned-workbench/entry.mjs'),index=text('apps/web/owned-workbench/index.html');
  const view=text('apps/web/owned-workbench/absorber-comparison-view.mjs'),example=text('apps/web/owned-workbench/absorber-comparison-example.mjs');
  const routes={entryImportsView:entry.includes("from './absorber-comparison-view.mjs'"),
    entryMountsPanel:entry.includes("mountAbsorberComparison(byId('absorber-comparison-panel'))"),
    entryLoadsSyntheticFixture:entry.includes('createSyntheticAbsorberComparisonEvidence'),
    htmlPanelAndNavigation:index.includes('id="absorber-comparison-panel"')&&index.includes('href="#absorber-comparison-panel"'),
    viewUsesSharedSdk:view.includes("packages/sdk/src/absorber-comparison.mjs")&&view.includes("packages/sdk/src/absorber-comparison-agent.mjs"),
    fixtureExplicitlyIllustrative:example.includes('illustrativeOnly:true'),
    usesFileLoaderOrNetwork:/\bfetch\s*\(|XMLHttpRequest|FileReader|type\s*=\s*["']file["']/i.test(view)};
  if(!routes.entryImportsView||!routes.entryMountsPanel||!routes.entryLoadsSyntheticFixture||!routes.htmlPanelAndNavigation||
    !routes.viewUsesSharedSdk||!routes.fixtureExplicitlyIllustrative||routes.usesFileLoaderOrNetwork)
    failures.push({path:'apps/web/owned-workbench',code:'ACTIVE_CONSUMER_BINDING_MISMATCH'});
  const photovoltaicWorkflow=text('.github/workflows/photovoltaic-comparison.yml');
  const photovoltaicChecker=text('scripts/check-photovoltaic-comparison.mjs');
  const photovoltaicWorkflowBinding={
    runsStaticEvidenceControls:photovoltaicWorkflow.includes('node --test tests/photovoltaic-checker-evidence.test.mjs'),
    invokesBoundedChecker:photovoltaicWorkflow.includes('node scripts/check-photovoltaic-comparison.mjs'),
    uploadsExpectedReport:photovoltaicWorkflow.includes('path: photovoltaic-comparison-evidence/report.json'),
    recordsNullPrerequisiteAndFailureStatus:photovoltaicChecker.includes('firstFailure')&&photovoltaicChecker.includes('captureFileEvidence')
  };
  if(Object.values(photovoltaicWorkflowBinding).some(value=>value!==true))
    failures.push({path:'.github/workflows/photovoltaic-comparison.yml',code:'PHOTOVOLTAIC_WORKFLOW_BINDING_MISMATCH'});
  return {state:failures.length?'rejected':'verified',scope:'static source/profile/workflow binding; no build, server or browser ran',
    paths:Object.fromEntries(Object.entries(files).map(([file,item])=>[file,publicFile(item)])),
    manifestPins,profiles:profileResults,routes,photovoltaicWorkflowBinding,failures};
}

export function captureFileEvidence(root,paths){
  return Object.fromEntries([...new Set(paths)].map(file=>[file,publicFile(inspectFile(root,file))]));
}
