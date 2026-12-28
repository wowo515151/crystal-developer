import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { mountPeriodicReferenceInspector } from '../apps/web/owned-workbench/periodic-reference-inspector-view.mjs';
import { inspectPeriodicBandSources } from '../packages/sdk/src/periodic-band-source-selection-native.mjs';

class ElementStub {
  constructor(tag = 'div') { this.tagName = tag; this.children = []; this.listeners = new Map(); this.attributes = {}; this.textContent = ''; this.value = ''; this.hidden = false; this.disabled = false; }
  setAttribute(key, value) { this.attributes[key] = value; }
  append(child) { this.children.push(child); }
  replaceChildren(...children) { this.children = children; }
  addEventListener(type, callback) { this.listeners.set(type, callback); }
  removeEventListener(type, callback) { if (this.listeners.get(type) === callback) this.listeners.delete(type); }
  fire(type) { return this.listeners.get(type)?.({ type, target: this }); }
}

function fixture(inspect = inspectPeriodicBandSources) {
  const parts = Object.fromEntries(['target', 'inspect', 'status', 'report'].map(name => [name, new ElementStub(name)]));
  const root = { querySelector(selector) { const match = /data-reference="([^"]+)"/.exec(selector); return match ? parts[match[1]] : null; } };
  const documentObject = { createElement: tag => new ElementStub(tag), createTextNode: text => ({ textContent: text, children: [] }) };
  const view = mountPeriodicReferenceInspector(root, { inspect, documentObject });
  return { parts, view };
}
const textOf = node => (node?.textContent || '') + (node?.children || []).map(textOf).join(' ');

test('mounted exact-target control renders calculation-specific rutile rows, source links and withholding', async () => {
  const ui = fixture();
  const { target, inspect, status, report } = ui.parts;
  assert.equal(target.children.length, 5);
  assert.equal(target.children[0].value, '');
  assert.equal(inspect.disabled, true);
  target.value = 'JVASP-5'; await target.fire('change');
  assert.equal(inspect.disabled, false);
  await inspect.fire('click');
  assert.equal(report.hidden, false);
  const rendered = textOf(report);
  assert.match(rendered, /Published screening facts for JVASP-5/);
  assert.match(rendered, /Table III band edges and same-point direct differences/);
  assert.match(rendered, /3\.046/);
  assert.match(rendered, /2\.950/);
  assert.match(rendered, /4\.554/);
  assert.match(rendered, /Calculation input: computational details/);
  assert.match(rendered, /Separately reported optimized cell/);
  assert.match(rendered, /Published bulk-rutile LDA\/BZW numerical reference/);
  assert.match(rendered, /exact-task-match-unverified/);
  assert.match(rendered, /Table III, rows 16 and 17 in printed order/);
  assert.match(rendered, /indirect difference 2\.950 eV/);
  assert.match(rendered, /direct Gamma difference is 3\.046 eV/);
  assert.match(status.textContent, /no project score or scientific validation/);
  assert.ok(report.children.some(node => node.tagName === 'table'));
  ui.view.dispose();
});

test('mounted silicon and graphite selections render exact available facts; unknown target clears prior report', async () => {
  const ui = fixture(); const { target, inspect, status, report } = ui.parts;
  target.value = 'JVASP-1002'; await target.fire('change'); await inspect.fire('click');
  let rendered = textOf(report);
  assert.match(rendered, /Partial printed PROCAR state/);
  assert.match(rendered, /0\.221/);
  assert.match(rendered, /Li32Si32/);
  assert.match(rendered, /spin: unknown/);
  assert.match(rendered, /15\.2 GiB/);
  target.value = 'JVASP-48'; await target.fire('change');
  assert.equal(report.hidden, true);
  assert.equal(report.children.length, 0);
  await inspect.fire('click'); rendered = textOf(report);
  assert.match(rendered, /Published graphite K-point valence separation/);
  assert.match(rendered, /0\.015/);
  assert.match(rendered, /Published π-band eigenvalues/);
  assert.match(rendered, /0\.711 eV/);
  assert.match(rendered, /0\.005 eV/);
  assert.match(rendered, /PBE Wannier step 5/);
  assert.match(rendered, /manual|Manually chosen to place the Dirac point at K/u);
  assert.match(rendered, /bilayer graphite/);
  assert.match(rendered, /web reader inaccessible/);
  assert.doesNotMatch(rendered, /Partial printed PROCAR state/);
  target.value = 'constructor'; await target.fire('change');
  assert.equal(inspect.disabled, true);
  assert.equal(report.hidden, true);
  assert.equal(report.children.length, 0);
  assert.match(status.textContent, /Choose an exact target/);
  ui.view.dispose();
});

test('stale async reference result is cleared after exact target becomes invalid', async () => {
  let release;
  const ui = fixture((request, signal) => new Promise(resolve => { release = () => resolve(inspectPeriodicBandSources(request, signal)); }));
  const { target, inspect, report } = ui.parts;
  target.value = 'JVASP-5'; await target.fire('change');
  const pending = inspect.fire('click');
  target.value = '__proto__'; await target.fire('change');
  release(); await pending;
  assert.equal(report.hidden, true);
  assert.equal(report.children.length, 0);
  ui.view.dispose();
});

test('owned workbench mounts the offline inspector in the retained periodic workflow', async () => {
  const [html, entry, view] = await Promise.all([
    readFile(new URL('../apps/web/owned-workbench/index.html', import.meta.url), 'utf8'),
    readFile(new URL('../apps/web/owned-workbench/entry.mjs', import.meta.url), 'utf8'),
    readFile(new URL('../apps/web/owned-workbench/periodic-reference-inspector-view.mjs', import.meta.url), 'utf8')
  ]);
  assert.match(html, /<details data-part="published-reference-inspector"/);
  assert.match(html, /<label>Exact target record/);
  assert.match(html, /role="status" aria-live="polite"/);
  assert.match(entry, /mountPeriodicReferenceInspector\(byId\('retained-plane-panel'\)\)/);
  assert.match(entry, /periodicReferenceInspector\.dispose\(\)/);
  assert.match(view, /inspect\(\{ mode: 'record-first', targetId \}\)/);
  assert.match(view, /No source bytes were opened/);
});
