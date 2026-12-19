import '/apps/web/chain-e/entry.mjs';

const el = id => document.getElementById(id);
const check = (condition, code) => { if (!condition) throw Error(code); };
const wait = async predicate => {
  const deadline = performance.now() + 10000;
  while (!predicate()) {
    if (performance.now() >= deadline) throw Error('DOM_TIMEOUT');
    await new Promise(resolve => setTimeout(resolve, 25));
  }
};
const digest = async text => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))),
  byte => byte.toString(16).padStart(2, '0')).join('');
const status = () => el('status').textContent;
async function run() {
  const cases = [];
  for (const [fixture, indices, spacing] of [['cubic',[1,0,0],4],['orthorhombic',[1,1,0],6 / Math.sqrt(13)]]) {
    el('fixture').value = fixture;
    ['h','k','l'].forEach((id, index) => { el(id).value = String(indices[index]); });
    el('run').click();
    await wait(() => status().startsWith('Native chain completed.') || status().startsWith('Run rejected:'));
    check(status().startsWith('Native chain completed.'), 'RUN_REJECTED');
    const source = JSON.parse(el('source').textContent).source;
    const plane = JSON.parse(el('plane').textContent);
    const mapping = JSON.parse(el('mapping').textContent);
    const steps = Array.from(el('steps').children, li => li.firstElementChild.textContent);
    check(source.id === 'synthetic:' + fixture && /^[0-9a-f]{64}$/.test(source.sha256) &&
      el('identity').textContent.includes(source.sha256), 'SOURCE');
    check(JSON.stringify(plane.millerIndices) === JSON.stringify(indices) &&
      Math.abs(plane.dSpacingAngstrom - spacing) < 1e-12, 'PLANE');
    check(mapping.units === 'angstrom' && Array.isArray(mapping.sites) && mapping.sites.length === 2, 'MAPPING');
    check(steps.length === 2 && steps.every(step => step.endsWith('succeeded')), 'STEPS');
    el('package').value = '';
    el('export').click();
    await wait(() => status() === 'Portable JSON ready in the text field.' || status().startsWith('Export rejected:'));
    const project = el('package').value;
    const doc = JSON.parse(project).revisions.at(-1).document;
    const record = doc.authoredRecords[0].result;
    check(record.inputs.record.source.sha256 === source.sha256 &&
      JSON.stringify(record.definition.nodes.find(node => node.id === 'plane').parameters.millerIndices) === JSON.stringify(indices),
      'EXPORT_BINDING');
    const projectSHA256 = await digest(project);
    el('reopen').click();
    await wait(() => status() === 'Integrity checked. Imported evidence remains unverified.' || status().startsWith('Package rejected:'));
    check(status() === 'Integrity checked. Imported evidence remains unverified.' &&
      el('identity').textContent.startsWith('Imported, integrity checked only') &&
      el('identity').textContent.includes(source.sha256), 'REOPEN');
    el('export').click();
    await wait(() => status() === 'Portable JSON ready in the text field.' || status().startsWith('Export rejected:'));
    check(await digest(el('package').value) === projectSHA256, 'REEXPORT');
    cases.push({ fixture, indices, sourceSHA256: source.sha256, projectSHA256, dSpacingAngstrom: plane.dSpacingAngstrom, steps });
  }
  ['h','k','l'].forEach(id => { el(id).value = '0'; });
  el('run').click();
  await wait(() => status().startsWith('Native chain completed.') || status().startsWith('Run rejected:'));
  check(status().startsWith('Native chain completed.') && el('plane').textContent === 'Plane unavailable.' &&
    Array.from(el('steps').children, li => li.firstElementChild.textContent).some(step => step.endsWith('failed')), 'ZERO_PLANE');
  return { ok: true, cases, zeroPlaneFailed: true };
}
let report;
try { report = await run(); } catch (error) { report = { ok: false, code: String(error.message).slice(0, 64) }; }
await fetch('/__chain_e_fixture_result', { method: 'POST', headers: { 'Content-Type': 'application/json',
  'X-Fixture-Nonce': new URL(location.href).searchParams.get('nonce') }, body: JSON.stringify(report) });
