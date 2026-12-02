import { lstatSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const reportPath = path.join(root, 'model-pipeline/onnx-wasm-pilot-evidence/report.json');
const temporaryPath = path.join(path.resolve(process.env.RUNNER_TEMP ?? ''), 'crystal-onnx-wasm-run');

function finalize() {
  const expectedParent = path.resolve(process.env.RUNNER_TEMP ?? '');
  let removed = false;
  try {
    if (path.dirname(temporaryPath) !== expectedParent || path.basename(temporaryPath) !== 'crystal-onnx-wasm-run') {
      throw new Error('cleanup-path-refused');
    }
    let stat;
    try { stat = lstatSync(temporaryPath); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (stat) {
      if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('cleanup-target-refused');
      rmSync(temporaryPath, { recursive: true, force: false });
    }
    removed = true;
  } catch {
    removed = false;
  }
  const report = JSON.parse(readFileSync(reportPath, 'utf8'));
  report.cleanup = { privateModelRowsAndRuntimeRemoved: removed,
    evidenceRetention: 'bounded-report-json-only', rawPackageOrModelArtifactsUploaded: false };
  if (!removed) { report.state = 'failed-cleanup-not-verified'; process.exitCode = 1; }
  const encoded = Buffer.from(JSON.stringify(report, null, 2) + '\n');
  if (encoded.length > 32768) throw new Error('report-limit');
  writeFileSync(reportPath, encoded);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { finalize(); }
  catch { process.exitCode = 1; }
}
