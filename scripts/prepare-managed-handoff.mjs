import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

// Bind each publication operation to its target and intended revision and content.
// Call before any mutation so duplicate rows cannot leave a partial publication.
export function managedOperationIds(namespace, rows) {
  if (typeof namespace !== 'string' || !/^[a-z0-9][a-z0-9-]{0,30}$/.test(namespace))
    throw new Error('Invalid operation namespace');
  const targets = new Set(), ids = new Set();
  return rows.map(({ target, revision, old, next }) => {
    if (typeof target !== 'string' || !target || target.split('/').some(p => !/^[A-Za-z0-9_.-]+$/.test(p) || p === '.' || p === '..') ||
        !Number.isSafeInteger(revision) || revision < 0 || !/^[a-f0-9]{64}$/.test(old) || !/^[a-f0-9]{64}$/.test(next))
      throw new Error('Invalid operation row');
    if (targets.has(target.toLowerCase())) throw new Error('Duplicate operation target: ' + target);
    targets.add(target.toLowerCase());
    const digest = createHash('sha256').update(JSON.stringify([target, revision, old, next])).digest('hex');
    const id = namespace + '-' + digest;
    if (ids.has(id)) throw new Error('Duplicate operation ID');
    ids.add(id);
    return id;
  });
}

// Check evidence before preparing a publication that will bind these files.
export function verifyManagedEvidence(workspace, evidence) {
  const root = realpathSync(workspace);
  for (const [file, expected] of Object.entries(evidence)) {
    if (!/^[a-f0-9]{64}$/.test(expected)) throw new Error('Invalid evidence pin: ' + file);
    const target = realpathSync(resolve(root, file));
    const local = relative(root, target);
    // Absolute references are explicit read-only evidence, such as human policy files.
    if (!isAbsolute(file) && (!local || local === '..' || local.startsWith('..' + sep) || isAbsolute(local)))
      throw new Error('Evidence outside workspace: ' + file);
    const actual = createHash('sha256').update(readFileSync(target)).digest('hex');
    if (actual !== expected) throw new Error('Evidence hash mismatch: ' + file);
  }
}

// Reserve the directory before preparing any files. Existing parcels are sealed.
export function reserveManagedHandoff(workspace, name) {
  if (!/^[a-z0-9][a-z0-9-]{0,120}$/.test(name)) throw new Error('Invalid handoff name');
  const root = realpathSync(workspace);
  const runtime = realpathSync(join(root, '.runtime'));
  if (dirname(runtime) !== root) throw new Error('Runtime directory is outside the workspace');
  const directory = resolve(runtime, name);
  if (dirname(directory) !== runtime) throw new Error('Invalid handoff directory');
  mkdirSync(directory); // EEXIST is fatal, including for an empty directory.
  function writeNew(file, contents) {
    if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,120}$/.test(file)) throw new Error('Invalid handoff file');
    if (realpathSync(directory) !== directory) throw new Error('Handoff directory changed');
    writeFileSync(join(directory, file), contents, { flag: 'wx' });
  }
  return Object.freeze({ directory, writeNew });
}
