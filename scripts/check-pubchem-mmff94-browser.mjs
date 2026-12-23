// GitHub-hosted UI contract only. Synthetic transport; no solver runtime is provisioned.
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { createPubChemMMFF94Server } from './serve-pubchem-mmff94.mjs';
import { acquirePubChemIdentityCapture } from '../packages/chains/src/pubchem-identity-data.ts';
import { makeFixtureFetch } from './pubchem-identity-fixtures.mjs';

const check = (condition, code) => { if (!condition) throw Error(code); };
check(process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer'
  && process.env.GITHUB_RUN_ATTEMPT === '1' && process.env.GITHUB_SHA === process.env.EXPECTED_SHA, 'HOST_SCOPE');
const chrome = '/opt/google/chrome/google-chrome';
const version = execFileSync(chrome, ['--version'], { encoding: 'utf8', timeout: 15000 }).trim();
const server = createPubChemMMFF94Server({
  search: async query => [{ id: '900000001', title: query }],
  acquire: async (cids, options) => {
    const { fetchFixture } = makeFixtureFetch();
    return acquirePubChemIdentityCapture(cids, { ...options, fetchImpl: async (...args) => {
      const response = await fetchFixture(...args);
      if (!String(args[0]).includes('/property/')) return response;
      const data = await response.json();
      data.PropertyTable.Properties[0].SMILES = 'CCO';
      return Response.json(data);
    } });
  }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const directory = mkdtempSync(join(process.env.RUNNER_TEMP, 'pubchem-mmff94-ui-'));
const child = spawn(chrome, ['--headless=new', '--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu',
  '--remote-debugging-port=0', '--user-data-dir=' + directory, 'about:blank'], { stdio: ['ignore','ignore','pipe'] });
let socket;
const exited = new Promise(resolve => child.once('exit', resolve));
try {
  const endpoint = await new Promise((resolve, reject) => {
    let output = '';
    const timer = setTimeout(() => reject(Error('CHROME_START_TIMEOUT')), 15000);
    child.stderr.on('data', chunk => {
      output = (output + chunk).slice(-8192);
      const match = output.match(/DevTools listening on (ws:\/\/127\.0\.0\.1:\d+)\//);
      if (match) { clearTimeout(timer); resolve(match[1]); }
    });
    child.once('error', reject);
    child.once('exit', () => { clearTimeout(timer); reject(Error('CHROME_EXIT')); });
  });
  const page = await (await fetch(endpoint.replace('ws:', 'http:') + '/json/new?about:blank', { method: 'PUT' })).json();
  socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  let sequence = 0;
  const pending = new Map();
  socket.onmessage = event => {
    const message = JSON.parse(event.data), waiter = pending.get(message.id);
    if (!waiter) return;
    pending.delete(message.id); clearTimeout(waiter.timer);
    if (message.error) waiter.reject(Error(message.error.message)); else waiter.resolve(message.result);
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++sequence;
    const timer = setTimeout(() => { pending.delete(id); reject(Error('CDP_TIMEOUT')); }, 10000);
    pending.set(id, { resolve, reject, timer }); socket.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async expression => {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true });
    check(!result.exceptionDetails, 'UI_EVALUATION'); return result.result.value;
  };
  const wait = async (expression, phase) => {
    const until = Date.now() + 10000;
    while (Date.now() < until) {
      if (await evaluate(expression)) return;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    const state = await evaluate("document.getElementById('status')?.textContent || document.readyState");
    throw Error('UI_WAIT_TIMEOUT_' + phase + ': ' + String(state).slice(0, 240));
  };
  await send('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/' });
  await wait("typeof document.getElementById('search')?.onclick === 'function'", 'MODULE_READY');
  await evaluate("document.getElementById('query').value='synthetic';document.getElementById('search').click()");
  await wait("document.getElementById('matches').options.length === 1", 'SEARCH');
  await evaluate("document.getElementById('prepare').click()");
  await wait("document.getElementById('input').value.includes('CCO')", 'PREPARE');
  check(await evaluate("document.getElementById('result').textContent === ''"), 'NO_AUTORUN');
  await evaluate("document.getElementById('cancel').click()");
  check(await evaluate("document.getElementById('input').value === '' && document.getElementById('run').disabled"), 'CANCEL');
  console.log(JSON.stringify({ browser: version, criterion: 'synthetic search, select, prepare, no autorun, cancel', solverExecuted: false }));
} finally {
  socket?.close(); child.kill(); await exited;
  await new Promise(resolve => server.close(resolve));
  rmSync(directory, { recursive: true, force: true });
}
