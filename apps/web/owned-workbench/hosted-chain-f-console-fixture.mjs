const consoleRoot = document.getElementById('native-command-console');
const viewRoot = document.getElementById('chain-f-panel');
const part = name => consoleRoot.querySelector('[data-part="' + name + '"]');
const view = name => viewRoot.querySelector('[data-part="' + name + '"]');
const nonce = new URL(location.href).searchParams.get('nonce');
let phase = 'BOOT', checkpoint = 'BOOT', checks = 0, commands = 0;
const check = (ok, code) => { if (!ok) throw Error(code); checks++; };
async function wait(predicate) {
  const end = performance.now() + 25000;
  while (!predicate()) {
    if (performance.now() > end) throw Error('DOM_TIMEOUT');
    await new Promise(resolve => setTimeout(resolve, 20));
  }
}
const status = () => part('status').textContent;
async function command(method, args, expected = true) {
  commands++;
  const request = { protocolVersion: 1, requestId: 'fixture:' + commands, method, arguments: args };
  part('request').focus(); check(document.activeElement === part('request'), 'KEYBOARD_FOCUS');
  part('request').value = JSON.stringify(request);
  part('request').dispatchEvent(new InputEvent('input', { bubbles: true }));
  part('run').click();
  await wait(() => !part('run').disabled && ['Command completed.', 'Command rejected.'].includes(status()));
  const response = JSON.parse(part('response').value);
  check(response.ok === expected, 'COMMAND_OUTCOME');
  return response;
}
const canonical = value => JSON.stringify(value, (_, item) => item && typeof item === 'object' && !Array.isArray(item)
  ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);
const equal = (a, b) => canonical(a) === canonical(b);
let report;
try {
  const { chainFClient, workbenchCatalogues } = await import('/apps/web/owned-workbench/entry.mjs');
  const { comparableChainFResult } = await import('/apps/web/chain-f/replay.mjs');
  const { createWorkbenchNativeCommandConsole } = await import('/apps/headless/src/workbench-native-command-console.js');
  const { agent } = await createWorkbenchNativeCommandConsole(workbenchCatalogues);
  await wait(() => status() === 'Native study commands are ready.' || status().includes('unavailable'));
  check(status() === 'Native study commands are ready.', 'CONSOLE_READY');
  await wait(() => view('status').textContent === 'Source studies loaded.' || view('status').textContent.includes('unavailable'));
  check(view('status').textContent === 'Source studies loaded.', 'VIEW_READY');
  phase = 'CAPABILITIES';
  const caps = await command('getCapabilities', {});
  check(caps.value.methods.includes('runChainF') && caps.value.methods.includes('inspectChainFProject') &&
    caps.value.sourceExecution === false && caps.value.publicR1 === false, 'METHODS');
  const reference = await command('getApiReference', { section: 'host' });
  check(reference.value.methods.some(x => x.name === 'runChainF') &&
    reference.value.methods.some(x => x.name === 'inspectChainFProject'), 'REFERENCE');
  phase = 'CASES';
  for (const request of [
    { studyId: 'synthetic:reference:pellet-a', unknowns: [] },
    { studyId: 'synthetic:reference:pellet-b', unknowns: ['energy','prices'] }
  ]) {
    checkpoint = 'VIEW_RUN';
    const select = view('study'); select.value = request.studyId;
    for (const input of view('unknowns').querySelectorAll('input')) input.checked = request.unknowns.includes(input.value);
    view('run').click();
    await wait(() => view('status').textContent === 'Native case retained. Inspect the conditional evidence.' ||
      view('status').textContent.startsWith('Run rejected:'));
    check(view('status').textContent.startsWith('Native case retained.'), 'VIEW_RUN');
    checkpoint = 'VIEW_EXPORT';
    view('export').click();
    const viewProject = view('package').value;
    const fromView = await chainFClient.inspect(viewProject);
    checkpoint = 'CONSOLE_RUN';
    const result = await command('runChainF', request);
    check(result.value.trust === 'native-produced' && typeof result.value.project === 'string', 'NATIVE_RESULT');
    const a = fromView.evidence, b = result.value.evidence;
    checkpoint = 'PARITY_CASE'; check(equal(a.case, b.case), 'CASE_PARITY');
    checkpoint = 'PARITY_EFFECTIVE'; check(equal(a.effective, b.effective), 'EFFECTIVE_PARITY');
    checkpoint = 'PARITY_OUTPUTS';
    for (const result of [a.result, b.result]) {
      check(equal(result.outputs, result.definition.outputs.map(id => result.results.find(node => node.id === id))),
        'OUTPUT_INTEGRITY');
    }
    checkpoint = 'PARITY_ARTIFACTS';
    check(equal(comparableChainFResult(a.result), comparableChainFResult(b.result)), 'DECLARED_VALUE_PARITY');
    checkpoint = 'AGENT_RUN';
    const agentResult = await agent.runChainF(request);
    check(agentResult.trust === 'native-produced' && equal(agentResult.evidence.case, a.case) &&
      equal(agentResult.evidence.effective, a.effective) &&
      equal(comparableChainFResult(agentResult.evidence.result), comparableChainFResult(a.result)), 'AGENT_PARITY');
    checkpoint = 'AGENT_INSPECT';
    const agentInspection = await agent.inspectChainFProject({ project: result.value.project });
    check(agentInspection.trust === 'integrity-checked-untrusted' && equal(agentInspection.evidence, b), 'AGENT_INSPECTION');
    const cost = b.result.outputs[0].artifact.value.cost;
    check(request.unknowns.length ? cost.costPerKgAccepted.status === 'unknown' && !cost.financiallyRankable :
      cost.costPerKgAccepted.status === 'known', 'COST_SCOPE');
    checkpoint = 'CONSOLE_INSPECT';
    const inspected = await command('inspectChainFProject', { project: viewProject });
    check(inspected.value.trust === 'integrity-checked-untrusted' && equal(inspected.value.evidence, a), 'INERT_VIEW');
    checkpoint = 'VIEW_REOPEN';
    view('package').value = result.value.project; view('reopen').click();
    await wait(() => view('status').textContent === 'Integrity checked. Imported evidence remains untrusted.' ||
      view('status').textContent.startsWith('Package rejected:'));
    check(view('status').textContent.startsWith('Integrity checked.'), 'VIEW_REOPEN');
    checkpoint = 'INERT_INSPECT';
    const imported = await command('inspectChainFProject', { project: result.value.project });
    check(imported.value.trust === 'integrity-checked-untrusted' && equal(imported.value.evidence, b), 'INERT_CONSOLE');
    checkpoint = 'TAMPER';
    const damaged = JSON.parse(result.value.project);
    damaged.revisions[0].document.authoredRecords[0].effective.flow.id = 'tampered';
    await command('inspectChainFProject', { project: JSON.stringify(damaged) }, false);
  }
  checkpoint = 'GUARDS';
  phase = 'GUARDS';
  check((await command('runChainF', { studyId: 'other', unknowns: [] }, false)).error.code === 'VALIDATION_FAILED', 'INVALID_STUDY');
  await command('runChainF', { studyId: 'synthetic:reference:pellet-a', unknowns: ['energy','energy'] }, false);
  await command('runChainF', { studyId: 'synthetic:reference:pellet-a', unknowns: [], source: {} }, false);
  await command('setSource', { source: 'ignored' }, false);
  part('request').value = JSON.stringify({ protocolVersion: 1, requestId: 'fixture:cancel',
    method: 'runChainF', arguments: { studyId: 'synthetic:reference:pellet-a', unknowns: [] } });
  part('request').dispatchEvent(new InputEvent('input', { bubbles: true }));
  part('run').click(); part('cancel').click();
  check(status() === 'Pending command cancelled.', 'CANCEL');
  await new Promise(resolve => setTimeout(resolve, 100));
  check(status() === 'Pending command cancelled.', 'STALE');
  report = { ok: true, checks, commands, keyboardFocus: true, parity: true, inertInspection: true,
    syntheticOnly: true, sourceExecution: false, publicR1: false, staleSuppressed: true };
} catch (error) {
  report = { ok: false, phase, checkpoint, code: /^[A-Z_]+$/.test(error.message) ? error.message : 'UNEXPECTED', checks, commands };
}
await fetch('/__native_console_result', { method: 'POST', headers: {
  'Content-Type': 'application/json', 'X-Fixture-Nonce': nonce }, body: JSON.stringify(report) });
