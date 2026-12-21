// Authored malformed inputs only. This fixture never issues a solver run or fetches a source.
const check = (ok, code) => { if (!ok) throw Error(code); };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function wait(test, code) {
  const end = performance.now() + 10000;
  while (!test()) { check(performance.now() < end, code); await sleep(20); }
}
const nonce = new URL(location.href).searchParams.get('nonce');
const embedded = location.pathname === '/index.html';
const prefix = embedded ? 'workbench-chain-b-' : '';
const el = name => { const node = document.getElementById(prefix + name); check(node, 'ELEMENT'); return node; };
const linked = node => {
  const id = node.getAttribute('aria-describedby'), message = document.getElementById(id);
  return node.getAttribute('aria-invalid') === 'true' && message?.textContent.length > 0 && document.activeElement === node;
};
const edit = (node, value) => { node.value = value; node.dispatchEvent(new Event('input', { bubbles: true })); };
try {
  await wait(() => document.getElementById(prefix + 'prepare'), 'MOUNT');
  const capture = el('capture'), project = el('project');
  edit(capture, '{'); el('prepare').click();
  check(linked(capture), 'CAPTURE_FEEDBACK');
  const captureId = capture.getAttribute('aria-describedby'), projectId = project.getAttribute('aria-describedby');
  check(captureId !== projectId && !project.hasAttribute('aria-invalid'), 'UNIQUE_LINKS');
  edit(capture, '{}');
  check(!capture.hasAttribute('aria-invalid') && document.getElementById(captureId).textContent === '', 'CAPTURE_CLEAR');
  el('prepare').click();
  await wait(() => el('status').textContent.startsWith('Source ') || el('status').textContent.startsWith('Source inspection unavailable.'), 'SOURCE_DIAGNOSTIC');
  check(!capture.hasAttribute('aria-invalid'), 'SOURCE_NOT_INPUT');
  edit(project, '{'); el('inspect').click();
  await wait(() => el('status').textContent.startsWith('Project rejected:'), 'PROJECT_REJECT');
  check(linked(project) && !capture.hasAttribute('aria-invalid'), 'PROJECT_FEEDBACK');
  edit(project, '{}');
  check(!project.hasAttribute('aria-invalid') && document.getElementById(projectId).textContent === '', 'PROJECT_CLEAR');
  el('inspect').click();
  check(el('status').textContent === 'Inspecting project.', 'PENDING');
  edit(project, 'edited while inspecting');
  await sleep(250);
  check(el('status').textContent === 'Inspection superseded. Prior result retained.' &&
    project.value === 'edited while inspecting' && !project.hasAttribute('aria-invalid') && !el('result').textContent, 'SUPERSEDED');
  if (!embedded) {
    sessionStorage.setItem('chain-b-feedback-standalone', 'passed');
    location.replace('/index.html?nonce=' + nonce);
  } else {
    check(sessionStorage.getItem('chain-b-feedback-standalone') === 'passed', 'STANDALONE');
    await fetch('/__chain_b_feedback_result', { method: 'POST', headers: { 'content-type': 'application/json', 'x-fixture-nonce': nonce },
      body: JSON.stringify({ ok: true, standalone: true, workbench: true }) });
  }
} catch (error) {
  await fetch('/__chain_b_feedback_result', { method: 'POST', headers: { 'content-type': 'application/json', 'x-fixture-nonce': nonce },
    body: JSON.stringify({ ok: false, code: String(error.message).replace(/[^A-Z_0-9]/g, '').slice(0, 64) }) });
}
