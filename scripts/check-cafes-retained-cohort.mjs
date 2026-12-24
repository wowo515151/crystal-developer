import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {lstatSync,readFileSync,realpathSync} from 'node:fs';
import {registerHooks} from 'node:module';
import path from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';

const sha=b=>createHash('sha256').update(b).digest('hex');
assert.equal(process.env.GITHUB_ACTIONS,'true');
assert.equal(process.env.RUNNER_ENVIRONMENT,'github-hosted');
assert.equal(process.env.RUNNER_OS,'Linux');
assert.equal(process.env.GITHUB_REPOSITORY,'wowo515151/crystal-developer');
assert.match(process.env.EXPECTED_SHA??'',/^[a-f0-9]{40}$/);
assert.equal(process.env.GITHUB_SHA,process.env.EXPECTED_SHA);
assert.equal(process.env.GITHUB_RUN_ATTEMPT,'1');
assert.equal(process.versions.node,'24.22.3');
assert.equal(process.env.ImageVersion,'20261129.29.1');
assert.ok(!process.env.NODE_OPTIONS&&!process.env.NODE_PATH);
const root=realpathSync(process.cwd());
const profileBytes=readFileSync('solver-pipeline/hosted-cafes-retained-cohort/runtime-graph.json');
assert.match(process.env.PROFILE_SHA256??'',/^[a-f0-9]{64}$/);
assert.equal(sha(profileBytes),process.env.PROFILE_SHA256);
const profile=JSON.parse(profileBytes),allowed=new Map();
assert.equal(profile.schema,1);assert.deepEqual(profile.externalRuntimeImports,[]);
const builtins=new Set(['node:assert/strict','node:crypto','node:fs/promises','node:zlib','node:util']);
for(const [relative,digest] of Object.entries(profile.files)){
  assert.match(relative,/^(packages|tests|apps|dataviewer|electronic-pipeline)\/[A-Za-z0-9_./-]+\.(ts|mjs|json|gz)$/);
  assert.ok(!relative.split('/').includes('..'));assert.match(digest,/^[a-f0-9]{64}$/);
  const file=path.join(root,relative);
  assert.ok(lstatSync(file).isFile()&&realpathSync(file)===file);
  assert.equal(sha(readFileSync(file)),digest);allowed.set(file,digest);
}
const hook=registerHooks({
  resolve(specifier,context,next){
    if(specifier.startsWith('node:')){assert.ok(builtins.has(specifier));return next(specifier,context);}
    assert.ok(specifier.startsWith('.')||specifier.startsWith('file:'),'foreign import held');
    const result=next(specifier,context),url=new URL(result.url);
    assert.equal(url.protocol,'file:');
    assert.ok(!url.search||url.search==='?cafes-fixed-native-v1'&&url.pathname.endsWith('/dataviewer/orbitals/library.mjs'));
    assert.ok(allowed.has(path.resolve(fileURLToPath(url))));return result;
  },
  load(url,context,next){
    if(url.startsWith('node:')){assert.ok(builtins.has(url));return next(url,context);}
    const file=path.resolve(fileURLToPath(url));assert.ok(allowed.has(file));
    assert.equal(sha(readFileSync(file)),allowed.get(file));return next(url,context);
  }
});
try{
  const {runCafesRetainedCohort}=await import(pathToFileURL(path.join(root,'tests/cafes-retained-cohort.mjs')).href);
  const result=await runCafesRetainedCohort();
  console.log('CAFES_RETAINED_COHORT_REPORT '+JSON.stringify({schema:1,sourceCommit:process.env.GITHUB_SHA,
    runId:process.env.GITHUB_RUN_ID,profileSHA256:process.env.PROFILE_SHA256,...result}));
  for(const c of Object.values(result.counts))assert.equal(c.failed,0);
}finally{hook.deregister();}
