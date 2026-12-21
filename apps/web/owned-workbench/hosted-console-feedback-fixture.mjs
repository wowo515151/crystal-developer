const root = document.getElementById('native-command-console');
const part = name => root.querySelector('[data-part="' + name + '"]');
const nonce = new URL(location.href).searchParams.get('nonce');
let phase = 'READY', checks = 0, commands = 0;
const check = (ok, code) => { if (!ok) throw Error(code); checks++; };
async function wait(predicate) {
  const end = performance.now() + 20000;
  while (!predicate()) {
    if (performance.now() > end) throw Error('DOM_TIMEOUT');
    await new Promise(resolve => setTimeout(resolve, 20));
  }
}
const status = () => part('status').textContent;
const response = () => JSON.parse(part('response').value);
const make = (method, args = {}) => ({ protocolVersion: 1, requestId: 'fixture:' + ++commands, method, arguments: args });
function enter(text) {
  part('request').focus();
  check(document.activeElement === part('request'), 'KEYBOARD_FOCUS');
  part('request').value = text;
  part('request').dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' }));
}
async function run(command, expected = true) {
  enter(typeof command === 'string' ? command : JSON.stringify(command));
  part('run').click();
  await wait(() => !part('run').disabled && (status() === 'Command completed.' || status() === 'Command rejected.'));
  const result = response();
  check(result.ok === expected, 'OUTCOME');
  return result;
}
let report;
try {
  await import('/apps/web/owned-workbench/entry.mjs');
  await wait(() => status() === 'Native study commands are ready.' || status().includes('unavailable'));
  check(status() === 'Native study commands are ready.', 'HOST_READY');
  phase = 'DISCOVER';
  const capabilities = await run(make('getCapabilities'));
  check(capabilities.value.execution === 'fixed-synthetic-study' && !capabilities.value.sourceExecution &&
    !capabilities.value.publicR1 && capabilities.value.methods.length === 4, 'CAPABILITIES');
  const reference = await run(make('getApiReference', { section: 'host' }));
  check(reference.value.methods.length === 4 && reference.value.methods.some(x => x.name === 'runSyntheticThermal'), 'REFERENCE');
  phase = 'VALIDATE';
  enter('{');
  part('check').focus(); part('check').click();
  const request = part('request'), feedback = part('request-error');
  check(request.getAttribute('aria-describedby') === feedback.id && feedback.id &&
    request.getAttribute('aria-invalid') === 'true' && feedback.textContent.length > 0 &&
    document.activeElement === request, 'CHECK_FIELD_FEEDBACK');
  enter(JSON.stringify(make('runSyntheticThermal', { case: 'wrong' })));
  check(!request.hasAttribute('aria-invalid') && !feedback.textContent, 'EDIT_CLEARS');
  part('run').focus(); part('run').click();
  await wait(() => !part('run').disabled && status() === 'Command rejected.');
  check(response().error.code === 'VALIDATION_FAILED' && request.getAttribute('aria-invalid') === 'true' &&
    feedback.textContent.length > 0 && document.activeElement === request, 'RUN_FIELD_FEEDBACK');
  check((await run(make('setSource'), false)).error.code === 'UNAVAILABLE' &&
    !request.hasAttribute('aria-invalid') && !feedback.textContent, 'UNAVAILABLE_NOT_FIELD_ERROR');
  enter('{');
  part('run').focus(); part('run').click();
  await wait(() => !part('run').disabled && status() === 'Command rejected.');
  check(response().error.code === 'INVALID_REQUEST' && request.getAttribute('aria-invalid') === 'true' &&
    document.activeElement === request, 'RUN_PARSE_FEEDBACK');
  enter(JSON.stringify(make('runSyntheticThermal', { case: 'reference' })));
  part('check').click();
  check(status() === 'Command structure is valid. No study was run.', 'CHECK');
  const duplicate = '{"protocolVersion":1,"protocolVersion":1}';
  check((await run(duplicate, false)).error.code === 'INVALID_REQUEST', 'DUPLICATE');
  check((await run(make('runSyntheticThermal', { case: 'not-a-fixture' }), false)).error.code === 'VALIDATION_FAILED', 'INVALID_CASE');
  check((await run(make('runSyntheticThermal', { case: 'reference', source: 'ignored' }), false)).error.code === 'VALIDATION_FAILED', 'EXTRA_FIELD');
  check((await run(make('setSource', { source: 'ignored' }), false)).error.code === 'UNAVAILABLE', 'SOURCE_HELD');
  check((await run(make('submitRun', {}), false)).error.code === 'UNAVAILABLE', 'GUEST_HELD');
  check((await run(' '.repeat(1048577), false)).error.code === 'RESOURCE_LIMIT', 'WIRE_LIMIT');
  phase = 'STUDY';
  const study = await run(make('runSyntheticThermal', { case: 'reference' }));
  check(study.value.trust === 'native-produced' && study.value.scope === 'synthetic-fixture-only' &&
    study.value.scientificAdmission === false && typeof study.value.project === 'string', 'STUDY_IDENTITY');
  const node = study.value.study.results[0];
  check(node.status === 'succeeded' && node.artifact.value.status === 'pass' &&
    Object.values(node.artifact.value.qualifications).every(x => x === false), 'STUDY_SCOPE');
  phase = 'INSPECT';
  const inspection = await run(make('inspectSyntheticThermalProject', { project: study.value.project }));
  check(inspection.value.trust === 'integrity-checked-untrusted' && !inspection.value.scientificAdmission &&
    inspection.value.project === study.value.project &&
    JSON.stringify(inspection.value.result) === JSON.stringify(study.value.study), 'INERT_INSPECTION');
  enter(JSON.stringify(make('getCapabilities')));
  check(part('freshness').textContent.includes('earlier request'), 'STALE');
  phase = 'CANCEL';
  enter(JSON.stringify(make('runSyntheticThermal', { case: 'reference' })));
  part('run').click(); part('cancel').click();
  check(status() === 'Pending command cancelled.' && part('cancel').disabled, 'CANCELLED');
  await new Promise(resolve => setTimeout(resolve, 100));
  check(status() === 'Pending command cancelled.', 'NO_STALE_PUBLICATION');
  phase = 'DISPOSE';
  const { mountNativeCommandConsole } = await import('/apps/web/native-command-console/view.mjs');
  const isolated = document.createElement('section'); document.body.append(isolated);
  const dispose = mountNativeCommandConsole(isolated);
  const local = name => isolated.querySelector('[data-part="' + name + '"]');
  await wait(() => !local('run').disabled);
  local('request').value = JSON.stringify(make('runSyntheticThermal', { case: 'reference' }));
  local('run').click(); dispose();
  const disposedStatus = local('status').textContent, disposedResponse = local('response').value;
  local('request').dispatchEvent(new InputEvent('input', { bubbles: true }));
  local('check').dispatchEvent(new MouseEvent('click', { bubbles: true }));
  await new Promise(resolve => setTimeout(resolve, 100));
  check(local('status').textContent === disposedStatus && local('response').value === disposedResponse,
    'DISPOSE_LISTENERS_AND_PUBLICATION');
  isolated.remove();
  report = { ok: true, checks, commands, keyboardFocus: true, syntheticOnly: true,
    inertInspection: true, sourceExecution: false, publicR1: false, staleSuppressed: true,
    fieldFeedback: true, disposedListeners: true };
} catch (error) {
  report = { ok: false, phase, code: String(error.message).slice(0, 96), checks, commands };
}
await fetch('/__console_feedback_result', { method: 'POST', headers: {
  'Content-Type': 'application/json', 'X-Fixture-Nonce': nonce }, body: JSON.stringify(report) });
