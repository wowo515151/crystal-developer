import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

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
