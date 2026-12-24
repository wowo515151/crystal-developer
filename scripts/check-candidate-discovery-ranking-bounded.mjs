import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {lstatSync,readFileSync,realpathSync} from 'node:fs';
import {registerHooks} from 'node:module';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
const sha=b=>createHash('sha256').update(b).digest('hex');
assert.equal(process.env.GITHUB_ACTIONS,'true');assert.equal(process.env.RUNNER_ENVIRONMENT,'github-hosted');
assert.equal(process.env.RUNNER_OS,'Linux');assert.equal(process.env.GITHUB_REPOSITORY,'wowo515151/crystal-developer');
assert.match(process.env.EXPECTED_SHA??'',/^[a-f0-9]{40}$/);assert.equal(process.env.GITHUB_SHA,process.env.EXPECTED_SHA);
assert.equal(process.env.GITHUB_RUN_ATTEMPT,'1');assert.equal(process.versions.node,'24.22.3');
assert.equal(process.env.ImageVersion,'20261129.29.1');assert.ok(!process.env.NODE_OPTIONS&&!process.env.NODE_PATH);
const root=realpathSync(process.cwd());
const bytes=readFileSync('solver-pipeline/hosted-candidate-discovery-ranking-v1/runtime-graph.json');
assert.match(process.env.PROFILE_SHA256??'',/^[a-f0-9]{64}$/);assert.equal(sha(bytes),process.env.PROFILE_SHA256);
const graph=JSON.parse(bytes),allowed=new Map();assert.equal(graph.schema,1);
const builtins=new Set(['node:assert/strict','node:crypto','node:fs/promises']);
assert.deepEqual([...graph.builtins].sort(),[...builtins].sort());
for(const [p,digest] of Object.entries(graph.files)){
  assert.match(p,/^(packages|apps\/headless\/src|tests)\/[A-Za-z0-9_./-]+\.(ts|mjs|json)$/);
  assert.ok(!p.split('/').includes('..'));assert.match(digest,/^[a-f0-9]{64}$/);
  const file=path.join(root,p);assert.ok(lstatSync(file).isFile()&&realpathSync(file)===file);
  assert.equal(sha(readFileSync(file)),digest);allowed.set(file,digest);
}
const hook=registerHooks({
  resolve(specifier,context,next){
    if(specifier.startsWith('node:')){assert.ok(builtins.has(specifier));return next(specifier,context);}
    assert.ok(specifier.startsWith('.')||specifier.startsWith('file:'),'foreign import held');
    const result=next(specifier,context);assert.equal(new URL(result.url).protocol,'file:');
    assert.ok(allowed.has(path.resolve(fileURLToPath(result.url))));return result;
  },
  load(url,context,next){
    if(url.startsWith('node:')){assert.ok(builtins.has(url));return next(url,context);}
    const file=path.resolve(fileURLToPath(url));assert.ok(allowed.has(file));assert.equal(sha(readFileSync(file)),allowed.get(file));
    return next(url,context);
  }
});
try{
  const {checkCandidateDiscoveryRanking}=await import(pathToFileURL(path.join(root,'tests/candidate-discovery-ranking-bounded.mjs')).href);
  const report=await checkCandidateDiscoveryRanking();
  console.log('CANDIDATE_DISCOVERY_RANKING_REPORT '+JSON.stringify({schema:1,sourceCommit:process.env.GITHUB_SHA,
    runId:process.env.GITHUB_RUN_ID,profileSHA256:process.env.PROFILE_SHA256,...report}));
}finally{hook.deregister();}
