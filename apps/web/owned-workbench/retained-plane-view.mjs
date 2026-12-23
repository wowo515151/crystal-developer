import { executeVerifiedRetainedReciprocalPlane } from '../../../packages/chains/src/retained-reciprocal-plane.ts';
import { projectVerifiedRetainedGeometry } from '../../../packages/chains/src/retained-geometry-projection.ts';
import { inspectVerifiedRetainedStructure } from '../../../packages/data/src/retained-structure.ts';

/** Explicit, disposable selection and execution in the owned workbench. */
export function mountRetainedPlaneView(root, host) {
  const el = part => root.querySelector('[data-part="' + part + '"]');
  let generation = 0, controller, owner, revision, prepared;
  const status = text => { el('status').textContent = text; };
  const clear = () => { generation++; controller?.abort(); controller = undefined; prepared = undefined;
    el('preview').textContent = ''; el('result').textContent = ''; el('run').disabled = true; };
  function projectChanged() {
    const current = host.current();
    if (current === owner && current?.state.project.revision === revision) return;
    clear(); owner = current; revision = current?.state.project.revision;
    el('structure').replaceChildren(new Option('Select a retained structure', ''));
    status('Load the retained catalogue for the active project.');
  }
  function capture() {
    const current = host.current();
    if (!current) throw Error('Open a project first.');
    const rev = current.state.project.revision, token = ++generation;
    controller?.abort(); controller = new AbortController();
    return { current, rev, token, signal: controller.signal,
      valid: () => token === generation && host.current() === current && current.state.project.revision === rev };
  }
  function checkPack(current, pack) {
    if (!current.document.packs.some(p => p.id === pack.id && p.version === pack.version && p.manifestSHA256 === pack.manifestSHA256))
      throw Error('The active project does not pin this catalogue.');
  }
  async function load() {
    clear();
    let ctx;
    try {
      ctx = capture();
      const catalogue = await host.openCatalogue();
      const listing = await inspectVerifiedRetainedStructure(catalogue, { operation: 'list' }, ctx.signal);
      if (!ctx.valid()) return;
      checkPack(ctx.current, listing.pack);
      const select = el('structure');
      select.replaceChildren(new Option('Select a retained structure', ''));
      for (const row of listing.structures) select.add(new Option(row.structureId.split(':').slice(-2)[0], row.structureId));
      status('Select a structure and declare Miller indices.');
    } catch (error) { if (!ctx || ctx.valid()) status(error.message || 'Catalogue unavailable.'); }
  }
  async function checkSelection() {
    clear();
    const structureId = el('structure').value;
    const indices = ['h','k','l'].map(part => el(part).valueAsNumber);
    if (!structureId || indices.some(n => !Number.isSafeInteger(n))) { status('Select a structure and enter integer indices.'); return; }
    let ctx;
    try {
      ctx = capture(); status('Checking source and operator applicability…');
      const catalogue = await host.openCatalogue();
      if (!ctx.valid()) return;
      const preview = await projectVerifiedRetainedGeometry(catalogue, { structureIds: [structureId], millerIndices: indices }, ctx.signal);
      if (!ctx.valid()) return;
      const entry = preview.entries[0];
      if (entry.status !== 'projected') { status(entry.reason || entry.status); return; }
      checkPack(ctx.current, entry.source.pack);
      prepared = { current: ctx.current, rev: ctx.rev, structureId, indices, binding: entry.bindingSHA256 };
      el('preview').textContent = JSON.stringify(entry, null, 2);
      el('run').disabled = false;
      status('Source and method input are eligible. Run explicitly.');
    } catch (error) { if (!ctx || ctx.valid()) status(error.code || error.message || 'Operation unavailable.'); }
  }
  async function run() {
    const selection = prepared;
    if (!selection || host.current() !== selection.current || selection.current.state.project.revision !== selection.rev) return;
    const { structureId, indices } = selection;
    clear();
    let ctx;
    try {
      ctx = capture(); status('Calculating reciprocal-plane geometry…');
      const catalogue = await host.openCatalogue();
      if (!ctx.valid()) return;
      const result = await executeVerifiedRetainedReciprocalPlane(catalogue, { structureId, millerIndices: indices }, ctx.signal);
      if (!ctx.valid() || el('structure').value !== structureId) return;
      const node = result.result.outputs[0], plane = node.artifact.value.plane;
      const projection = result.result.inputs.projection, source = projection.source;
      if (projection.bindingSHA256 !== selection.binding) throw Error('Source selection changed.');
      el('preview').textContent = JSON.stringify(projection, null, 2);
      prepared = selection; el('run').disabled = false;
      status(source.structureId + ' · ' + result.method + ' · ' + plane.dSpacingAngstrom + ' Å · inverse-angstrom, no 2π');
      el('result').textContent = JSON.stringify(result, null, 2);
    } catch (error) { if (!ctx || ctx.valid()) status(error.code || error.message || 'Operation unavailable.'); }
  }
  const changed = () => { clear(); status('Selection changed. Run explicitly.'); };
  for (const part of ['structure','h','k','l']) el(part).addEventListener('input', changed);
  el('load').addEventListener('click', load);
  el('check').addEventListener('click', checkSelection);
  el('run').addEventListener('click', run);
  el('cancel').addEventListener('click', () => { clear(); status('Operation cancelled.'); });
  projectChanged();
  return { projectChanged, dispose: clear };
}
