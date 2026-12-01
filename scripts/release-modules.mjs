import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

const sha256 = value => createHash('sha256').update(value).digest('hex');
export function describeModuleChunk(chunk, { lane, root, lock }) {
  assert.ok(chunk.type === 'chunk' && typeof chunk.code === 'string');
  const normalizedRoot = root.replaceAll('\\', '/').replace(/\/$/, '');
  const modules = Object.entries(chunk.modules).map(([id, information]) => {
    const clean = id.replaceAll('\\', '/').split('?')[0];
    const marker = clean.indexOf('/node_modules/');
    let packageLocation, packageName;
    if (marker >= 0) {
      const relative = clean.slice(marker + 1);
      packageLocation = Object.keys(lock.packages).filter(location => location && !lock.packages[location].link
        && relative.startsWith(location + '/')).sort((a, b) => b.length - a.length)[0];
      assert.ok(packageLocation, 'An actual bundled dependency must identify its reviewed lock entry');
      packageName = packageLocation.slice(packageLocation.lastIndexOf('node_modules/') + 'node_modules/'.length);
      assert.match(packageName, /^(?:@[A-Za-z0-9_.-]+\/)?[A-Za-z0-9_.-]+$/);
    }
    const relative = clean.startsWith(normalizedRoot + '/') ? clean.slice(normalizedRoot.length + 1) : undefined;
    const renderedBytes = information.renderedLength === undefined ? null : information.renderedLength;
    assert.ok(renderedBytes === null || Number.isSafeInteger(renderedBytes) && renderedBytes >= 0);
    return { idSHA256: sha256(id), renderedBytes,
      ...(relative && /^[A-Za-z0-9_./@+% -]{1,512}$/.test(relative) ? { path: relative } : {}),
      ...(packageLocation ? { packageLocation, packageName } : {}) };
  });
  return { lane, file: chunk.fileName, codeSHA256: sha256(chunk.code), isEntry: chunk.isEntry,
    imports: [...chunk.imports], dynamicImports: [...chunk.dynamicImports], modules };
}
export function verifyWrittenModuleChunk(receipt, writtenFiles) {
  assert.match(receipt.codeSHA256, /^[a-f0-9]{64}$/);
  const matching = writtenFiles.filter(file => file.sha256 === receipt.codeSHA256 && file.path.endsWith('.js'));
  assert.ok(matching.length > 0, 'Actual module receipt has no identical final written JavaScript');
  return { ...receipt, writtenFiles: matching.map(file => ({ path: file.path, sha256: file.sha256, bytes: file.bytes })) };
}
export function productionModuleInventory({ source, releaseId, records, writtenFiles }) {
  assert.match(source.commit, /^[a-f0-9]{40}$/);
  assert.ok(records.length > 0 && records.length <= 5000);
  return { schema: 2, kind: 'production-release-module-inventory', sourceCommit: source.commit, source: { ...source }, releaseId,
    chunks: records.map(receipt => verifyWrittenModuleChunk(receipt, writtenFiles)),
    methodology: 'Actual bundler module IDs/lock package identities with exact code hashes bound to final written JS. Main records are captured after final output generation; Worker records must match identical final written bytes. No module code/source bodies are retained.' };
}
