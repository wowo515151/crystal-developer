import assert from 'node:assert/strict';

export const releaseHTMLInputs = Object.freeze({
  workbench: 'apps/web/index.html', headless: 'apps/web/headless/index.html',
});
export const releaseHTMLOutputs = Object.freeze({ workbench: 'index.html', headless: 'headless/index.html' });

/** Resolve authored navigation and emitted assets against the actual HTML path.
 * This accepts ../ from the nested entry only when it stays inside the app base.
 */
export function localHTMLReference(reference, base, htmlPath) {
  assert.equal(typeof reference, 'string');
  assert.ok(reference.length <= 4096 && !reference.includes('\\'));
  if (reference.startsWith('#') || reference.startsWith('data:')) return undefined;
  const origin = 'https://release.invalid';
  const resolved = new URL(reference, new URL(base + htmlPath, origin));
  assert.equal(resolved.origin, origin, 'HTML reference leaves the configured origin');
  assert.ok(!resolved.username && !resolved.password);
  const pathname = decodeURIComponent(resolved.pathname);
  assert.ok(pathname.startsWith(base) && !pathname.includes('\\'), 'HTML reference leaves the configured app base');
  assert.ok(!pathname.split('/').some(part => part === '..' || part === '.'), 'Encoded path traversal is forbidden');
  return pathname.slice(base.length);
}
function attributes(text) {
  const result = new Map();
  for (const match of text.matchAll(/([^\s=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)) {
    const name = match[1].toLowerCase();
    assert.ok(!result.has(name), 'Duplicate HTML attribute');
    result.set(name, match[2] ?? match[3] ?? match[4] ?? '');
  }
  return result;
}
/** Pure first-party static load accounting; dynamic chunks are measured later by browser gates. */
export function entryStaticShell({ html, htmlPath, base, chunks }) {
  assert.ok(/^\/(?:[A-Za-z0-9_-]+\/)?$/.test(base));
  assert.ok(/^[A-Za-z0-9_/-]+\.html$/.test(htmlPath) && !htmlPath.split('/').includes('..'));
  assert.equal(typeof html, 'string'); assert.ok(Buffer.byteLength(html) <= 2 * 1024 * 1024);
  assert.ok(chunks instanceof Map && chunks.size <= 5000);
  let references = 0;
  for (const match of html.matchAll(/\b(?:src|href)\s*=\s*(["'])(.*?)\1/gi)) {
    assert.ok(++references <= 1000); localHTMLReference(match[2], base, htmlPath);
  }
  const files = new Set([htmlPath]), entryChunks = [], preloads = [];
  for (const match of html.matchAll(/<(script|link)\b([^>]*)>/gi)) {
    const values = attributes(match[2]);
    if (match[1].toLowerCase() === 'script' && values.get('type')?.toLowerCase() === 'module') {
      assert.ok(values.has('src'), 'Production module must be an emitted asset');
      const relative = localHTMLReference(values.get('src'), base, htmlPath), chunk = chunks.get(relative);
      assert.ok(chunk?.lane === 'main' && chunk.isEntry, 'HTML module is not a known main entry chunk');
      entryChunks.push(relative);
    }
    if (match[1].toLowerCase() === 'link' && values.has('href')) {
      const relation = values.get('rel')?.toLowerCase().split(/\s+/) ?? [];
      if (relation.includes('stylesheet')) {
        const relative = localHTMLReference(values.get('href'), base, htmlPath);
        assert.ok(relative?.endsWith('.css')); files.add(relative);
      }
      if (relation.includes('modulepreload')) {
        const relative = localHTMLReference(values.get('href'), base, htmlPath);
        assert.ok(chunks.has(relative), 'HTML preload is not a known chunk'); preloads.push(relative);
      }
    }
  }
  assert.ok(entryChunks.length > 0, 'HTML has no actual emitted module entry');
  const pending = [...entryChunks, ...preloads];
  while (pending.length) {
    const name = pending.pop();
    if (files.has(name)) continue;
    const chunk = chunks.get(name);
    assert.ok(chunk && chunk.lane === 'main', 'Static import is missing from the main chunk inventory');
    files.add(name);
    for (const dependency of chunk.imports) if (!files.has(dependency)) pending.push(dependency);
  }
  return { html: htmlPath, entryChunks: [...new Set(entryChunks)].sort(), files: [...files].sort() };
}
