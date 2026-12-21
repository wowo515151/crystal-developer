// Hosted workbench text-mode fixture. Only authored finite points are supplied.
const check = (ok, code) => { if (!ok) throw Error(code); };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function wait(test, code) {
  const end = performance.now() + 20000;
  while (!test()) { check(performance.now() < end, code); await sleep(20); }
}
const nativeFetch = fetch.bind(globalThis);
const RealDate = Date, fixed = '2026-12-21T00:00:00.000Z';
globalThis.Date = class extends RealDate {
  constructor(...args) { super(...(args.length ? args : [fixed])); }
  static now() { return new RealDate(fixed).getTime(); }
};
const nonce = new URL(location.href).searchParams.get('nonce');
const el = id => { const node = document.getElementById(id); check(node, 'ELEMENT'); return node; };
const part = name => el('workbench-chain-a-' + name);
let input;
const edit = value => { input.value = value; input.dispatchEvent(new Event('input', { bubbles: true })); };
const feedback = () => document.getElementById(input.getAttribute('aria-describedby'));
const linked = () => input.getAttribute('aria-invalid') === 'true' && feedback()?.textContent && document.activeElement === input;
globalThis.fetch = async (url, init) => {
  const u = new URL(typeof url === 'string' ? url : url.url, location.href);
  if (u.origin === 'https://pubchem.ncbi.nlm.nih.gov') {
    check(/^\/rest\/pug\/compound\/cid\/11\/SDF$/.test(u.pathname) && u.searchParams.get('record_type') === '3d', 'PROVIDER');
    const atoms = [[0,0,0],[1,0,0],[0,1,0]].map(p => p.map(x => x.toFixed(4).padStart(10)).join('') + ' C');
    return new Response(['11','Authored synthetic fixture 3D','','  3  0  0  0  0  0            999 V2000',
      ...atoms,'M  END','> <PUBCHEM_COMPOUND_CID>','11','','$$$$',''].join('\n'), { status:200 });
  }
  check(u.origin === location.origin, 'EXTERNAL'); return nativeFetch(url, init);
};
let report;
try {
  await import('/apps/web/owned-workbench/entry.mjs');
  input = part('package');
  el('chain-a-cids').value = '11'; el('chain-a-acquire').click();
  await wait(() => el('chain-a-acquire-status').textContent.startsWith('Retained 1'), 'CAPTURE');
  part('run').click(); await wait(() => part('status').textContent.startsWith('Completed '), 'RUN');
  part('export').click(); await wait(() => !!input.value, 'EXPORT');
  const original = input.value, identity = part('identity').textContent;
  edit('{'); part('reopen').click();
  await wait(() => part('status').textContent.startsWith('Package rejected:'), 'INVALID');
  check(linked(), 'INVALID_FEEDBACK');
  const bad = JSON.parse(original); bad.entries.find(x => x.id === 'project').data += ' ';
  edit(JSON.stringify(bad));
  check(!input.hasAttribute('aria-invalid') && feedback().textContent === '', 'CLEAR');
  part('reopen').click(); await wait(() => part('status').textContent.startsWith('Package rejected:'), 'TAMPER');
  check(linked() && part('identity').textContent === identity, 'TAMPER_PRESERVE');
  edit(original); part('reopen').click();
  await wait(() => part('status').textContent.startsWith('Package integrity checked.'), 'VALID');
  const importedIdentity = part('identity').textContent;
  check(importedIdentity.includes('Imported result'), 'IMPORTED');
  part('export').click(); await wait(() => part('status').textContent.startsWith('Portable JSON ready'), 'IMPORTED_EXPORT');
  const prior = input.value;
  part('reopen').click();
  check(part('status').textContent === 'Inspecting portable evidence.' && !input.disabled, 'PENDING');
  edit('edited while inspecting'); await sleep(250);
  check(part('status').textContent.startsWith('Pending inspection superseded.') && part('identity').textContent === importedIdentity &&
    !input.hasAttribute('aria-invalid'), 'SUPERSEDED');
  part('export').click(); await wait(() => part('status').textContent.startsWith('Portable JSON ready'), 'REEXPORT');
  check(input.value === prior, 'PRIOR_EXPORT');
  report = {ok:true, textMode:true, feedback:true, superseded:true, priorExport:true};
} catch (error) { report = {ok:false, code:String(error.message).replace(/[^A-Z_0-9]/g,'').slice(0,64)}; }
await nativeFetch('/__chain_a_text_result', {method:'POST',headers:{'content-type':'application/json','x-fixture-nonce':nonce},
  body:JSON.stringify(report)});
