import { inspectProjectResearchPackageArtifacts, restoreOwnedProjectResearchPackageInert } from '../../headless/src/project-research-package.ts';
import { sha256Text } from '../../../packages/chains/src/sha256.ts';

/** Explicit, inert new-project import. Package text never supplies host compatibility. */
export function mountProjectRestore(container, { store, compatibility, openProject }) {
  const label = document.createElement('label'), input = document.createElement('textarea');
  label.textContent = 'Research package JSON '; input.rows = 5; input.maxLength = 2097152;
  input.dataset.part = 'text'; label.append(input); container.append(label);
  const button = (text, part) => { const node = document.createElement('button'); node.type = 'button'; node.textContent = text; node.dataset.part = part; container.append(node); return node; };
  const inspect = button('Inspect package', 'inspect'), restore = button('Restore as new project', 'restore'), cancel = button('Cancel restore', 'cancel'), open = button('Open restored project', 'open');
  const status = document.createElement('pre'); status.dataset.part = 'status'; status.setAttribute('role', 'status'); container.append(status);
  let inspected = null, restored = null, pending = null, generation = 0, disposed = false;
  const show = value => { status.textContent = typeof value === 'string' ? value : JSON.stringify(value, null, 2); };
  const sync = () => { inspect.disabled = Boolean(pending); restore.disabled = Boolean(pending || !inspected || restored);
    cancel.disabled = !pending; open.disabled = Boolean(pending || !restored); input.disabled = Boolean(pending); };
  const edited = () => { generation++; inspected = restored = null; show('Inspect the current text before restoring.'); sync(); };
  const inspectText = async () => {
    if (pending || disposed) return;
    const text = input.value, ticket = ++generation; inspected = restored = null;
    const controller = new AbortController(); pending = controller; sync(); show('Inspecting package…');
    try {
      const result = await inspectProjectResearchPackageArtifacts(text, store.services, sha256Text);
      if (disposed || ticket !== generation || controller.signal.aborted) return;
      inspected = text;
      const latest = result.original.revisions.at(-1);
      show({ status: 'Integrity checked, untrusted; no execution authority', originalProjectId: result.original.id,
        revision: latest.revision, packageSHA256: result.manifest.integrity.sha256,
        dependencies: result.manifest.dependencies.map(({ id, version, kind, availability, rightsStatus }) => ({ id, version, kind, availability, rightsStatus })),
        executed: false, replayPerformed: false });
    } catch { if (!disposed && ticket === generation) show('Package could not be validated. Nothing was restored.'); }
    finally {
      if (controller.signal.aborted && !disposed && ticket === generation) show('Inspection cancelled. Nothing was restored.');
      if (pending === controller) pending = null; if (!disposed) sync();
    }
  };
  const restoreText = async () => {
    if (pending || disposed || !inspected || inspected !== input.value || restored) return;
    const text = inspected, ticket = generation, controller = new AbortController(); pending = controller; sync();
    const id = 'project:' + crypto.randomUUID(); show('Restoring a new project…');
    try {
      const host = await compatibility();
      const result = await restoreOwnedProjectResearchPackageInert(store, text,
        { newProjectId: id, packs: host.packs, input: host.input, signal: controller.signal }, sha256Text);
      if (disposed || ticket !== generation) return;
      restored = result.state.project.id;
      show({ status: 'Committed as a new project; open explicitly', projectId: restored, revision: result.state.project.revision,
        durability: result.state.durability, importedInert: result.importedInert, executed: result.executed,
        replayPerformed: result.replayPerformed, scientificQualification: result.scientificQualification,
        replayBlockers: result.replayBlockers, missingDependencies: result.missingDependencies });
    } catch (error) {
      if (!disposed && ticket === generation) show(error?.code === 'CANCELLED' ? 'Restore cancelled before commit.'
        : 'Restore not confirmed. Try opening the target ID before retrying. Target: ' + id);
    } finally { if (pending === controller) pending = null; if (!disposed) sync(); }
  };
  const cancelRestore = () => pending?.abort();
  const openRestored = () => { if (restored && !pending) openProject(restored); };
  input.addEventListener('input', edited); inspect.addEventListener('click', inspectText); restore.addEventListener('click', restoreText);
  cancel.addEventListener('click', cancelRestore); open.addEventListener('click', openRestored); edited();
  return { dispose() { disposed = true; generation++; pending?.abort(); input.removeEventListener('input', edited);
    inspect.removeEventListener('click', inspectText); restore.removeEventListener('click', restoreText);
    cancel.removeEventListener('click', cancelRestore); open.removeEventListener('click', openRestored); } };
}
