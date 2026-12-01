import assert from 'node:assert/strict';
import test from 'node:test';
import { entryStaticShell, localHTMLReference, releaseHTMLInputs, releaseHTMLOutputs } from './release-entries.mjs';

const chunks = new Map([
  ['assets/visual.js', { lane: 'main', isEntry: true, imports: ['assets/shared.js', 'assets/react.js'], dynamicImports: ['assets/renderer.js'] }],
  ['assets/headless.js', { lane: 'main', isEntry: true, imports: ['assets/shared.js'], dynamicImports: ['assets/science.js'] }],
  ['assets/shared.js', { lane: 'main', isEntry: false, imports: [] }],
  ['assets/react.js', { lane: 'main', isEntry: false, imports: [] }],
  ['assets/renderer.js', { lane: 'main', isEntry: false, imports: [] }],
  ['assets/science.js', { lane: 'main', isEntry: false, imports: [] }],
  ['assets/worker.js', { lane: 'worker', isEntry: true, imports: [] }],
]);
test('two production HTML inputs retain distinct output entry names', () => {
  assert.deepEqual(Object.keys(releaseHTMLInputs), ['workbench', 'headless']);
  assert.equal(releaseHTMLInputs.headless, 'apps/web/headless/index.html');
  assert.equal(releaseHTMLOutputs.headless, 'headless/index.html');
});
test('visual/headless static closures include shared dependencies but never union all entries', () => {
  const visual = entryStaticShell({ html: '<link href="/crystal-developer/assets/visual.css" rel="stylesheet"><script src="/crystal-developer/assets/visual.js" type="module"></script>',
    htmlPath: 'index.html', base: '/crystal-developer/', chunks });
  const headless = entryStaticShell({ html: '<a href="../">Workbench</a><a href="../docs/agent-guide.txt">For agents</a><script type="module" src="../assets/headless.js"></script>',
    htmlPath: 'headless/index.html', base: '/crystal-developer/', chunks });
  assert.deepEqual(visual.files, ['assets/react.js', 'assets/shared.js', 'assets/visual.css', 'assets/visual.js', 'index.html']);
  assert.deepEqual(headless.files, ['assets/headless.js', 'assets/shared.js', 'headless/index.html']);
  assert.ok(!headless.files.includes('assets/science.js') && !headless.files.includes('assets/react.js'));
});
test('module preload/static cycles remain finite and actual Worker entries are excluded', () => {
  const cyclic = new Map(chunks);
  cyclic.set('assets/shared.js', { lane: 'main', isEntry: false, imports: ['assets/headless.js'] });
  const shell = entryStaticShell({ html: '<link rel="modulepreload" href="/assets/shared.js"><script type="module" src="/assets/headless.js"></script>',
    htmlPath: 'headless/index.html', base: '/', chunks: cyclic });
  assert.deepEqual(shell.files, ['assets/headless.js', 'assets/shared.js', 'headless/index.html']);
  assert.throws(() => entryStaticShell({ html: '<script type="module" src="/assets/worker.js"></script>', htmlPath: 'index.html', base: '/', chunks }));
});
test('nested navigation stays within the app base and rejects origin/root/traversal escapes', () => {
  assert.equal(localHTMLReference('../docs/agent-guide.txt', '/crystal-developer/', 'headless/index.html'), 'docs/agent-guide.txt');
  assert.equal(localHTMLReference('../', '/crystal-developer/', 'headless/index.html'), '');
  for (const bad of ['../../private', '/docs/agent-guide.txt', 'https://elsewhere.invalid/app.js', 'javascript:alert(1)', '..\\private', '%2f..%2f..%2fprivate']) {
    assert.throws(() => localHTMLReference(bad, '/crystal-developer/', 'headless/index.html'));
  }
});
test('missing/inline/ambiguous/uncontrolled entry references cannot become shell evidence', () => {
  for (const html of ['<script type="module" src="/crystal-developer/assets/missing.js"></script>', '<script type="module">inert</script>',
    '<script type="module" src="/crystal-developer/assets/headless.js" src="https://elsewhere.invalid/a.js"></script>',
    '<script type="module" src="data:text/javascript,inert"></script>']) {
    assert.throws(() => entryStaticShell({ html, htmlPath: 'index.html', base: '/crystal-developer/', chunks }));
  }
});
