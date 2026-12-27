import { inspectProjectResearchPackageArtifacts, restoreOwnedProjectResearchPackageInert } from '../../headless/src/project-research-package.ts';
import { ResearchImportStaging } from '../../headless/src/research-import-staging.ts';
import { sha256Text } from '../../../packages/chains/src/sha256.ts';
import { inspectResearchPackageDeclaredIdentities } from '../../../packages/projects/src/research-package-dependencies.ts';

/** Explicit, inert new-project import. Package text never supplies host compatibility. */
export function mountProjectRestore(container, { store, compatibility, openProject }) {
  const label = document.createElement('label'), input = document.createElement('textarea');
  label.textContent = 'Research package JSON '; input.rows = 5; input.maxLength = 2097152;
  input.dataset.part = 'text'; label.append(input); container.append(label);
  const button = (text, part) => { const node = document.createElement('button'); node.type = 'button'; node.textContent = text; node.dataset.part = part; container.append(node); return node; };
  const inspect = button('Inspect package', 'inspect'), restore = button('Restore as new project', 'restore'), cancel = button('Cancel restore', 'cancel'), open = button('Open restored project', 'open');
  const status = document.createElement('pre'); status.dataset.part = 'status'; status.setAttribute('role', 'status'); container.append(status);
  let inspected = null, restored = null, pending = null, staging = null, generation = 0, disposed = false;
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
        formatCapability: result.manifest.formatCapability ?? 'legacy-unadvertised',
        dependencies: result.manifest.dependencies.map(({ id, version, kind, availability, rightsStatus, unavailableReason }) =>
          ({ id, version, kind, availability, rightsStatus, unavailableReason })),
        missingDependencyTraces: result.dependencyTraces,
        declaredNativeIdentities: inspectResearchPackageDeclaredIdentities(result.manifest),
        identityScope: 'Untrusted source declarations; not payload hashes or rights decisions',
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
      if (controller.signal.aborted) throw Object.assign(Error(), { code: 'CANCELLED' });
      let result;
      const stage = new ResearchImportStaging(sha256Text, async (body, newProjectId, signal) => {
        result = await restoreOwnedProjectResearchPackageInert(store, body,
          { newProjectId, packs: host.packs, input: host.input, signal }, sha256Text);
        const state = result.state;
        return { projectId: state.project.id, revision: state.project.revision, imported: true, executed: false,
          activeProjectUnchanged: true, replayPerformed: false, scientificQualification: 'not-assessed',
          replayBlockers: result.replayBlockers, missingDependencyCount: result.missingDependencies.length,
          missingDependencyTraces: result.dependencyTraces,
          durability: state.durability, unsaved: state.unsaved, warning: state.warning ?? null };
      }, () => crypto.randomUUID(), () => Date.now());
      staging = stage;
      try {
        const bytes = new TextEncoder().encode(text).byteLength, hash = await sha256Text(text);
        if (controller.signal.aborted) throw Object.assign(Error(), { code: 'CANCELLED' });
        const staged = stage.stageImport({ format: 'crystal-research-package', version: 1, bytes, sha256: hash });
        for (let offset = 0; offset < text.length;) {
          let end = Math.min(text.length, offset + staged.maxChunkUTF16);
          if (end < text.length && /[\uD800-\uDBFF]/.test(text.charAt(end - 1))) end--;
          const chunk = stage.writeImportChunk({ handle: staged.handle, offsetUTF16: offset, text: text.slice(offset, end) });
          offset = chunk.nextOffsetUTF16;
        }
        await stage.importResearchPackage({ handle: staged.handle, newProjectId: id });
      } finally { stage.close(); if (staging === stage) staging = null; }
      if (disposed || ticket !== generation) return;
      restored = result.state.project.id;
      show({ status: 'Committed as a new project; open explicitly', projectId: restored, revision: result.state.project.revision,
        durability: result.state.durability, importedInert: result.importedInert, executed: result.executed,
        replayPerformed: result.replayPerformed, scientificQualification: result.scientificQualification,
        replayBlockers: result.replayBlockers, missingDependencies: result.missingDependencies,
        missingDependencyTraces: result.dependencyTraces });
    } catch (error) {
      if (!disposed && ticket === generation) show(error?.code === 'CANCELLED' ? 'Restore cancelled before commit.'
        : 'Restore not confirmed. Try opening the target ID before retrying. Target: ' + id);
    } finally { if (pending === controller) pending = null; if (!disposed) sync(); }
  };
  const cancelRestore = () => { pending?.abort(); staging?.close(); };
  const openRestored = () => { if (restored && !pending) openProject(restored); };
  // Recheck the entire package in this panel. The caller cannot approve a restore.
  function prepareInspection(text) {
    if (pending || disposed || restored || typeof text !== 'string' || !text.trim() || text.length > input.maxLength ||
        (input.value && input.value !== text)) return false;
    input.value = text;
    edited();
    input.focus();
    void inspectText();
    return true;
  }
  input.addEventListener('input', edited); inspect.addEventListener('click', inspectText); restore.addEventListener('click', restoreText);
  cancel.addEventListener('click', cancelRestore); open.addEventListener('click', openRestored); edited();
  return { prepareInspection, dispose() { disposed = true; generation++; pending?.abort(); staging?.close(); input.removeEventListener('input', edited);
    inspect.removeEventListener('click', inspectText); restore.removeEventListener('click', restoreText);
    cancel.removeEventListener('click', cancelRestore); open.removeEventListener('click', openRestored); } };
}
