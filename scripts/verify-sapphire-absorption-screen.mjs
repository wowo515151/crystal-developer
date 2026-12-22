import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { buildOwnedWorkbench } from './build-owned-workbench.mjs';
import { sendLocalText } from './local-static-host.mjs';
import { screenSapphireAbsorption } from '../packages/sdk/src/sapphire-absorption-native.mjs';
import { dispatchSapphireAbsorptionAgent } from '../packages/sdk/src/sapphire-absorption-agent.mjs';

import { createSapphireAbsorptionExample } from '../apps/web/owned-workbench/sapphire-absorption-example.mjs';

const check = (condition, code) => { if (!condition) throw Error(code); };
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const profilePath = 'solver-pipeline/hosted-sapphire-absorption-screen/profile.json';
const fixture = 'apps/web/owned-workbench/hosted-sapphire-absorption-screen-fixture.mjs';
const phases = new Set(['IDENTITY','SOURCE','NATIVE','BUILD','HOST','BROWSER','FIXTURE','FIXTURE_BOOT','FIXTURE_CASES','FIXTURE_BOUNDS','FIXTURE_CANCEL','FIXTURE_CHANGE','PARITY','CLEANUP']);
let phase = 'IDENTITY';
async function main() {
  const expected = process.env.EXPECTED_SHA ?? '', probe = process.env.PROBE_ID ?? '';
  check(process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer' &&
    /^[a-f0-9]{40}$/.test(expected) && process.env.GITHUB_SHA === expected &&
    /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(probe) &&
    process.env.GITHUB_RUN_ATTEMPT === '1' && process.versions.node === '24.22.3' &&
    process.env.ImageVersion === '20261129.29.1', 'HOSTED_IDENTITY');
  const chrome = '/opt/google/chrome/google-chrome';
  check(execFileSync(chrome, ['--version'], { encoding: 'utf8', timeout: 15000 }).trim() ===
    'Google Chrome 158.0.8127.88', 'CHROME_IDENTITY');
  phase = 'SOURCE';
  const profile = JSON.parse(readFileSync(profilePath, 'utf8'));
  const pins = new Set([...profile.files, ...profile.assets].map(file => file.path));
  for (const file of [...profile.files, ...profile.assets]) check(sha(readFileSync(file.path)) === file.sha256, 'SOURCE_PIN');
  const manifest = JSON.parse(readFileSync('scripts/owned-workbench-manifest.json', 'utf8'));
  check([...manifest.modules, ...manifest.assets, ...manifest.notices, manifest.entry, manifest.html, manifest.style]
    .every(item => pins.has(item.path)) && pins.has(fixture), 'BUILD_INPUT_CLOSURE');
  phase = 'NATIVE';
  const source=readFileSync('packages/applications/data/sapphire-malitson-dodge.json','utf8');
  const native=[];
  const cases=[['reference','pass'],['absorption-fail','fail'],['missing','unknown'],['wrong-frequency','unknown'],
  ['wrong-polarization','unknown'],['convention','unknown'],['bounds','unknown'],['geometry','unknown'],['required','unknown']];
  for(const [kind,status] of cases){
    const request=createSapphireAbsorptionExample();
    if(kind==='absorption-fail')request.samples[0].ordinary.record.value.value.value=0.02;
  if(kind==='missing')request.samples[0].ordinary=null;
  if(kind==='wrong-frequency')request.samples[0].ordinary.record.conditions.frequency.value*=1.1;
  if(kind==='wrong-polarization')request.samples[0].ordinary.record.conditions.direction='electric-parallel-to-c';
  if(kind==='convention')request.samples[0].ordinary.convention='decadic-intensity';
  if(kind==='bounds')request.uncertaintyPolicy='require-bounds';
  if(kind==='geometry')request.geometry='unspecified';
  if(kind==='required')request.required=['damage','continuous-band'];
    const value=await screenSapphireAbsorption(source,request);
    const command={protocolVersion:1,requestId:'sapphire:screen',method:'materials.sapphire.absorptionScreen',arguments:[source,request]};
    const response=JSON.parse(await dispatchSapphireAbsorptionAgent(JSON.stringify(command)));
    check(response.ok&&JSON.stringify(response.value)===JSON.stringify(value),'AGENT_PARITY');
    check(value.status===status&&!value.qualification&&value.sourceSHA256==='dbdc839efce897cd5af2c14863138fdfe9246a859d417496127f1afc141bcf1b','SCOPE');
    if(kind==='reference')check(Math.abs(value.samples[0].absorption.ordinary.nominalPerM-0.5)<1e-12&&
      Math.abs(value.samples[0].absorption.extraordinary.nominalPerM-0.8)<1e-12,'UNIT_CONVERSION');
    native.push(sha(JSON.stringify(value)));
  }
  const abort=new AbortController();abort.abort();
  const good=createSapphireAbsorptionExample();
  const reversed=structuredClone(good);reversed.samples.reverse();
  for(const [text,request,signal] of [[source,{...good,temperatureC:50},undefined],[source,reversed,undefined],
    [source+' ',good,undefined],[source,{...good,samples:[]},undefined],[source,good,abort.signal]]){
    let rejected=false;try{await screenSapphireAbsorption(text,request,signal);}catch{rejected=true;}check(rejected,'GUARD');
  }
  const temp = mkdtempSync(join(process.env.RUNNER_TEMP, 'sapphire-absorption-screen-'));
  let server, browser, timer, result;
  const cleanup = { browserExitObserved: false, groupSignal: null, serverClosed: false, tempRemoved: false };
  try {
    phase = 'BUILD';
    const built = buildOwnedWorkbench(join(temp, 'build'));
    const buildBytes = readFileSync(join(built.output, 'workbench-build.json'));
    check(sha(buildBytes) === built.manifestSHA256, 'BUILD_PIN');
    const routes = new Map();
    for (const item of JSON.parse(buildBytes).files) {
      check(/^[A-Za-z0-9_./-]+$/.test(item.path) && item.path.split('/').every(p => p && p !== '.' && p !== '..'), 'OUTPUT_PATH');
      const bytes = readFileSync(join(built.output, item.path));
      check(bytes.length === item.bytes && sha(bytes) === item.sha256, 'OUTPUT_PIN');
      routes.set('/' + item.path, bytes);
    }
    routes.set('/' + fixture, readFileSync(fixture));
    const html = routes.get('/index.html').toString('utf8');
    check(html.split('</body>').length === 2, 'HTML_BINDING');
    routes.set('/index.html', Buffer.from(html.replace('</body>', '<script type="module" src="/' + fixture + '"></script>\n</body>')));
    const nonce = randomBytes(24).toString('hex');
    let accept, reject, origin;
    const outcome = new Promise((yes, no) => { accept = yes; reject = no; });
    phase = 'HOST';
    server = createServer(async (request, response) => {
      if (request.headers.host !== new URL(origin).host) { response.writeHead(400); response.end(); return; }
      if (request.method === 'POST' && request.url === '/__sapphire_absorption_screen_result') {
        if (request.headers.origin !== origin || request.headers['x-fixture-nonce'] !== nonce) {
          response.writeHead(403); response.end(); return;
        }
        try {
          let body = '';
          for await (const chunk of request) { body += chunk; check(body.length <= 65536, 'BODY_SIZE'); }
          const report = JSON.parse(body); response.writeHead(200); response.end(); accept(report);
        } catch { response.writeHead(400); response.end(); reject(Error('REPORT_PARSE')); }
        return;
      }
      const url = new URL(request.url, origin), bytes = routes.get(url.pathname);
      if (request.method !== 'GET' || !bytes || (url.search && !(url.pathname === '/index.html' && url.search === '?nonce=' + nonce))) {
        response.writeHead(404); response.end(); return;
      }
      const type = url.pathname.endsWith('.html') ? 'text/html; charset=utf-8' : url.pathname.endsWith('.css') ? 'text/css; charset=utf-8' :
        url.pathname.endsWith('.json') ? 'application/json; charset=utf-8' : /\.(mjs|js)$/.test(url.pathname) ? 'text/javascript; charset=utf-8' : 'application/octet-stream';
      sendLocalText(response, bytes, type);
    });
    await new Promise((yes, no) => { server.once('error', no); server.listen(0, '127.0.0.1', yes); });
    origin = 'http://127.0.0.1:' + server.address().port;
    phase = 'BROWSER';
    browser = spawn(chrome, ['--headless','--no-first-run','--no-default-browser-check','--disable-background-networking',
      '--disable-component-update','--disable-sync','--disable-extensions',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--user-data-dir=' + join(temp, 'chrome'), origin + '/index.html?nonce=' + nonce],
      { detached: true, stdio: ['ignore','ignore','pipe'] });
    browser.stderr.resume();
    browser.once('error', () => reject(Error('BROWSER_SPAWN')));
    browser.once('exit', () => reject(Error('BROWSER_EXIT')));
    timer = setTimeout(() => reject(Error('BROWSER_TIMEOUT')), 90000);
    phase = 'FIXTURE';
    const report = await outcome;
    if (report.ok !== true && ['BOOT','CASES','BOUNDS','CANCEL','CHANGE'].includes(report.phase)) phase = 'FIXTURE_' + report.phase;
    check(report.ok === true && report.checks === 12 && report.rows.length === 9 && Array.isArray(report.rows), 'FIXTURE');
    phase = 'PARITY';
    check(JSON.stringify(report.rows) === JSON.stringify(native), 'BROWSER_NATIVE_PARITY');
    result = { sourceCommit: expected, profileSHA256: sha(readFileSync(profilePath)), buildManifestSHA256: built.manifestSHA256,
      checks: report.checks, cases: native.length, buildFiles: built.files };
  } finally {
    clearTimeout(timer);
    if (browser?.pid) {
      try { process.kill(-browser.pid, 'SIGKILL'); cleanup.groupSignal = 'sent'; }
      catch (error) { cleanup.groupSignal = error.code === 'ESRCH' ? 'group-absent' : 'failed'; }
      if (browser.exitCode === null && browser.signalCode === null) await new Promise(done => {
        const limit = setTimeout(done, 2000); browser.once('exit', () => { clearTimeout(limit); done(); });
      });
      cleanup.browserExitObserved = browser.exitCode !== null || browser.signalCode !== null;
    }
    if (server?.listening) {
      server.closeAllConnections();
      await new Promise(done => { const limit = setTimeout(done, 2000); server.close(() => { cleanup.serverClosed = true; clearTimeout(limit); done(); }); });
    }
    const actual = realpathSync(temp), parent = realpathSync(process.env.RUNNER_TEMP);
    check(dirname(actual) === parent && actual.startsWith(resolve(parent, 'sapphire-absorption-screen-')), 'TEMP_CONTAINMENT');
    rmSync(actual, { recursive: true, force: true }); cleanup.tempRemoved = true;
    if (result) phase = 'CLEANUP';
    check(cleanup.browserExitObserved && cleanup.groupSignal !== 'failed' && cleanup.serverClosed && cleanup.tempRemoved, 'CLEANUP');
  }
  return result;
}
try {
  const result = await main();
  check(/^[a-f0-9]{40}$/.test(result.sourceCommit) && /^[a-f0-9]{64}$/.test(result.profileSHA256) &&
    /^[a-f0-9]{64}$/.test(result.buildManifestSHA256), 'OUTPUT');
  console.log('SAPPHIRE_ABSORPTION_SCREEN_PASSED ' + [result.sourceCommit, result.profileSHA256,
    result.buildManifestSHA256, result.checks, result.cases, result.buildFiles].join(','));
} catch {
  console.log('SAPPHIRE_ABSORPTION_SCREEN_PHASE_' + (phases.has(phase) ? phase : 'IDENTITY') + '_FAILED');
  process.exitCode = 1;
}
