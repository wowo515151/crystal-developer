/** Download a solver result while keeping its object URL alive for the browser's download handoff. */
export function downloadSolverResultJson(result, {
  BlobConstructor = Blob,
  URLApi = URL,
  documentRef = document,
  privateWorkerTrace = false,
  schedule = globalThis.setTimeout,
} = {}) {
  if (!result) return false;

  const blob = new BlobConstructor([JSON.stringify(result, null, 2) + '\n'], { type: 'application/json' });
  const url = URLApi.createObjectURL(blob);
  const link = documentRef.createElement('a');
  link.href = url;
  link.download = privateWorkerTrace === true ? 'cafes-worker-trace.json' : 'solver-result.json';
  try {
    documentRef.body.append(link);
    link.click();
  } finally {
    link.remove();
    schedule(() => URLApi.revokeObjectURL(url), 1000);
  }
  return true;
}
