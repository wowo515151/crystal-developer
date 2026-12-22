import { validateRDKitDescriptorInput } from '/dataviewer/solvers/adapters/rdkit-descriptors-contract.mjs';
import { descriptorGuard, descriptorGuardCodes } from './genuine-descriptor-guards.mjs';
const check = (value, code) => { if (!value) throw Error(code); };
const wait = async (predicate, code) => {
  const deadline = performance.now() + 45000;
  while (!predicate()) {
    check(performance.now() < deadline, code);
    await new Promise(resolve => setTimeout(resolve, 25));
  }
};
const el = id => document.getElementById(id);
const a = name => el('chain-a-panel').querySelector('[data-part="' + name + '"]');
const cids = ['180','887','2519'];
const allowed = new Set(cids.flatMap(cid => ['3d','2d'].map(d =>
  'https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/' + cid + '/SDF?record_type=' + d)));
const realFetch = globalThis.fetch.bind(globalThis), seen = new Set();
globalThis.fetch = (url, init = {}) => {
  const address = typeof url === 'string' ? url : url.url, parsed = new URL(address, location.href);
  if (parsed.origin === location.origin) return realFetch(url, init);
  check(allowed.has(address) && !seen.has(address) && seen.size < 6, 'PROVIDER_SCOPE');
  seen.add(address); return realFetch(url, { ...init, redirect: 'error', credentials: 'omit' });
};
let report;
try {
  await import('/apps/web/owned-workbench/entry.mjs');
  el('title').value = 'Hosted descriptor guard inspection'; el('create').click();
  await wait(() => el('project-state').textContent.includes('revision 1'), 'CREATE');
  el('chain-a-cids').value = cids.join(','); el('chain-a-acquire').click();
  await wait(() => el('chain-a-acquire-status').textContent.startsWith('Retained '), 'ACQUIRE');
  a('run').click(); await wait(() => a('status').textContent.startsWith('Completed '), 'CHAIN_A');
  a('export').click(); await wait(() => a('package').value.length > 0, 'EXPORT');
  const pkg = JSON.parse(a('package').value), capture = pkg.entries.find(item => item.id === 'source').data;
  const selected = capture.records.find(row => row.cid === '180');
  check(capture.cids.join(',') === cids.join(',') && selected && !('unavailable' in selected) &&
    typeof selected.sdf === 'string', 'SOURCE_BINDING');
  const digest = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(selected.sdf)))]
    .map(n => n.toString(16).padStart(2, '0')).join('');
  check(digest === selected.sha256, 'SOURCE_BINDING');
  const ends = [...selected.sdf.matchAll(/^M  END(?:\r?\n|$)/gm)];
  check(ends.length === 1, 'SOURCE_BOUNDARY');
  const end = ends[0], molBlock = selected.sdf.slice(0, end.index + end[0].length);
  let guard = 'ACCEPTED';
  try { validateRDKitDescriptorInput({ molBlock }); }
  catch (error) { guard = descriptorGuard(error, molBlock); }
  check(descriptorGuardCodes.includes(guard) && guard !== 'UNCLASSIFIED', 'GUARD_UNKNOWN');
  report = { ok: true, phase: 'COMPLETE', guard };
} catch (error) {
  const codes = ['CREATE','ACQUIRE','CHAIN_A','EXPORT','SOURCE_BINDING','SOURCE_BOUNDARY','GUARD_UNKNOWN','PROVIDER_SCOPE'];
  report = { ok: false, phase: codes.includes(error?.message) ? error.message : 'UNCLASSIFIED' };
} finally { globalThis.fetch = realFetch; }
await realFetch('/__genuine_descriptor_fixed_column', { method: 'POST', headers: {
  'Content-Type': 'application/json', 'X-Fixture-Nonce': new URL(location.href).searchParams.get('nonce')
}, body: JSON.stringify(report) });
