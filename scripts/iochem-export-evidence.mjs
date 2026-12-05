export function iochemExportSourceMetadata(bundle) {
  if (!bundle || bundle.schema !== 'crystal-developer.volume-field.v1' || !bundle.field || typeof bundle.field !== 'object') {
    throw new TypeError('The ioChem export does not match the volume-field bundle contract.');
  }
  const quantity = String(bundle.field.quantity || '');
  const sourceSampling = bundle.field.sourceSampling ?? null;
  const sourceDownload = bundle.field.sourceDownload ?? null;
  if (quantity === 'orbital') {
    if (sourceSampling !== null || sourceDownload !== null) throw new TypeError('An orbital export cannot claim density sampling or download metadata.');
    return { quantity, sourceSampling: null, sourceDownload: null };
  }
  if (quantity === 'electron-density') {
    if (!sourceSampling || typeof sourceSampling !== 'object' || !sourceDownload || typeof sourceDownload !== 'object') {
      throw new TypeError('A retrieved density export must retain its source sampling and download metadata on the field.');
    }
    return { quantity, sourceSampling, sourceDownload };
  }
  throw new TypeError(`Unsupported ioChem volume quantity: ${quantity || '(empty)'}`);
}
