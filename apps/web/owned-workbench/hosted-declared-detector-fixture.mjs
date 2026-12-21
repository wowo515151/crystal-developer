import { canonical } from '/packages/imports/src/json.js';
import { sha256Text } from '/packages/chains/src/sha256.js';
import { declaredDetectorExampleSource } from '/packages/chains/src/declared-detector-workbench.js';
import { mountDeclaredDetector } from '/apps/web/declared-detector/view.mjs';

const check = (condition, code) => { if (!condition) throw Error(code); };
const part = (root, name) => root.querySelector('[data-part="' + name + '"]');
const status = root => part(root, 'status')?.textContent ?? '';
let phase = 'mount', fetchCount = 0;
const realFetch = globalThis.fetch.bind(globalThis);
globalThis.fetch = (...args) => { fetchCount++; return realFetch(...args); };
async function wait(predicate) {
  const end = performance.now() + 15000;
  while (!predicate()) {
    check(performance.now() < end, 'DOM_TIMEOUT');
    await new Promise(resolve => setTimeout(resolve, 25));
  }
}
function edit(root, value) {
  const input = part(root, 'request'); input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}
async function click(root, name, expected) {
  part(root, name).click();
  await wait(() => status(root).startsWith(expected) || status(root).startsWith('Study rejected'));
  check(status(root).startsWith(expected), 'ACTION_REJECTED');
}
const nonce = new URL(location.href).searchParams.get('nonce');
let report;
try {
  const root = document.getElementById('declared-detector-panel');
  await wait(() => part(root, 'request')?.value.length > 0);
  await wait(() => status(document.getElementById('chain-f-panel')) === 'Source studies loaded.');
  const before = fetchCount, initial = part(root, 'request').value, request = JSON.parse(initial);
  phase = 'example';
  check(request.spectrum.source.origin === 'synthetic-fixture' &&
    request.spectrum.source.sha256 === await sha256Text(declaredDetectorExampleSource), 'SOURCE');
  const field = part(root, 'request'); field.focus();
  check(document.activeElement === field && !part(root, 'run').disabled, 'KEYBOARD_FOCUS');
  const temperature = part(root, 'temperature');
  temperature.value = ''; temperature.dispatchEvent(new Event('input', { bubbles: true }));
  part(root, 'apply').click();
  const temperatureError = document.getElementById(temperature.getAttribute('aria-describedby'));
  check(temperature.getAttribute('aria-invalid') === 'true' && temperatureError?.textContent &&
    document.activeElement === temperature, 'INLINE_CONDITION_ERROR');
  temperature.value = '300'; temperature.dispatchEvent(new Event('input', { bubbles: true }));
  check(!temperature.hasAttribute('aria-invalid') && !temperatureError.textContent, 'CONDITION_ERROR_CLEARED');
  part(root, 'apply').click();
  edit(root, '{'); part(root, 'run').click();
  await wait(() => status(root).startsWith('Study rejected'));
  const requestError = document.getElementById(field.getAttribute('aria-describedby'));
  check(field.getAttribute('aria-invalid') === 'true' && requestError?.textContent && document.activeElement === field,
    'INLINE_JSON_ERROR');
  edit(root, initial);
  check(!field.hasAttribute('aria-invalid') && !requestError.textContent, 'JSON_ERROR_CLEARED');
  await click(root, 'run', 'Declared study complete.');
  const first = JSON.parse(part(root, 'result').textContent), summary = JSON.parse(part(root, 'summary').textContent);
  check(first.result.response.status === 'known' && first.result.response.unit === 'A/W' &&
    first.result.current.status === 'unknown' && first.result.noise.status === 'unknown' &&
    first.result.responseTime.status === 'unknown' && first.result.scientificAdmission === false &&
    summary.biasV === -1 && summary.temperatureK === 300 && summary.area.unit === 'cm2' &&
    first.inputSHA256 === await sha256Text(canonical(request)), 'DECLARED_BINDING');
  part(root, 'export').click();
  const original = part(root, 'portable').value;
  check(canonical(JSON.parse(original)) === canonical(first), 'EXPORT_CAPTURE');
  phase = 'stale-inspection';
  const portable = part(root, 'portable');
  part(root, 'inspect').click();
  check(!part(root, 'cancel').disabled, 'INSPECTION_PENDING');
  portable.value = '{'; portable.dispatchEvent(new Event('input', { bubbles: true }));
  check(status(root).startsWith('Pasted study changed.') && part(root, 'cancel').disabled, 'INSPECTION_EDIT_CANCELLED');
  await new Promise(resolve => setTimeout(resolve, 250));
  check(status(root).startsWith('Pasted study changed.') &&
    part(root, 'identity').textContent.startsWith('Calculated from declarations') &&
    JSON.parse(part(root, 'result').textContent).resultSHA256 === first.resultSHA256, 'STALE_INSPECTION_SUPPRESSED');
  part(root, 'export').click(); check(portable.value === original, 'RETAINED_EXPORT_IDENTITY');
  phase = 'edited';
  const wavelength = part(root, 'wavelength'); wavelength.value = '700';
  wavelength.dispatchEvent(new Event('input', { bubbles: true }));
  check(part(root, 'run').disabled && part(root, 'export').disabled, 'PENDING_CONDITIONS');
  part(root, 'apply').click();
  const changed = JSON.parse(part(root, 'request').value);
  check(changed.point.x === 700 && !part(root, 'run').disabled, 'APPLIED_CONDITIONS');
  check(part(root, 'export').disabled && part(root, 'identity').textContent === 'No current result.', 'STALE_EXPORT');
  await click(root, 'run', 'Declared study complete.');
  const second = JSON.parse(part(root, 'result').textContent);
  check(second.inputSHA256 !== first.inputSHA256 && second.result.response.wavelengthNm === 700 &&
    second.result.response.value !== first.result.response.value, 'EDITED_BINDING');
  phase = 'incompatible';
  changed.scenario.biasV = 0; edit(root, JSON.stringify(changed)); part(root, 'run').click();
  await wait(() => status(root).startsWith('Study rejected'));
  check(status(root).includes('response.contextBinding') && part(root, 'export').disabled &&
    field.getAttribute('aria-invalid') === 'true' && document.activeElement === field && requestError.textContent,
  'CONTEXT_REJECT');
  phase = 'cancel';
  part(root, 'example').click(); part(root, 'run').click();
  check(!part(root, 'cancel').disabled, 'PENDING');
  part(root, 'cancel').click();
  await new Promise(resolve => setTimeout(resolve, 250));
  check(status(root).startsWith('Pending study cancelled.') && part(root, 'export').disabled &&
    part(root, 'identity').textContent === 'No current result.', 'LATE_RESULT');
  phase = 'portable';
  part(root, 'portable').value = original;
  await click(root, 'inspect', 'Imported study inspected.');
  check(part(root, 'identity').textContent.startsWith('Imported, integrity checked only'), 'INERT_IMPORT');
  part(root, 'export').click(); check(part(root, 'portable').value === original, 'EXACT_REEXPORT');
  const tampered = JSON.parse(original); tampered.result.scientificAdmission = true;
  part(root, 'portable').value = JSON.stringify(tampered); part(root, 'inspect').click();
  await wait(() => status(root).startsWith('Study rejected'));
  check(part(root, 'identity').textContent.startsWith('Imported, integrity checked only'), 'PRIOR_RETAINED');
  phase = 'disposal';
  const temporary = document.createElement('div'); document.body.append(temporary);
  const mounted = mountDeclaredDetector(temporary);
  part(temporary, 'run').click(); mounted.dispose(); mounted.dispose();
  await new Promise(resolve => setTimeout(resolve, 250));
  check(temporary.children.length === 0 && fetchCount === before, 'DISPOSE_OR_NETWORK');
  temporary.remove();
  report = { ok: true, inputSHA256: first.inputSHA256, resultSHA256: first.resultSHA256,
    editedInputSHA256: second.inputSHA256, editedResultSHA256: second.resultSHA256,
    sourceSHA256: request.spectrum.source.sha256, focus: true, mismatchRejected: true, cancellationObservedMs: 250,
    inertTamperRejected: true, fieldErrorsAndFocus: true, clearAfterEdit: true, staleInspectionSuppressed: true,
    retainedExportIdentity: true, noFetch: true, disposal: true };
} catch { report = { ok: false, phase }; }
await realFetch('/__declared_detector_result', { method: 'POST', headers: { 'Content-Type': 'application/json',
  'X-Fixture-Nonce': nonce }, body: JSON.stringify(report) });
