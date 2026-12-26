import { ArtifactStore, canonicalJson } from './store.ts';
import { sha256Text } from '../../chains/src/sha256.ts';
import { object, parseJSON } from '../../imports/src/json.ts';

/**
 * The host retains both pins separately from the untrusted record. The receipt
 * stays readable after restart but carries no selection or run capability.
 */
export async function inspectArtifactReceipt(store: ArtifactStore, requestText: string,
  expectedRequestSHA256: string, expectedRecordSHA256: string) {
  const deny = () => { throw Error('INSPECTION_SCOPE_MISMATCH'); };
  if (typeof requestText !== 'string' || requestText.length > 32768 ||
      await sha256Text(requestText) !== expectedRequestSHA256 ||
      typeof expectedRecordSHA256 !== 'string' || !/^[0-9a-f]{64}$/.test(expectedRecordSHA256)) deny();
  const request = object(parseJSON(requestText), ['schema','scope','projectId','artifactId','methodId',
    'methodVersion','source','processVersion','inputs']);
  if (!request.inputs || typeof request.inputs !== 'object' || Array.isArray(request.inputs) ||
      !Object.keys(request.inputs).length) deny();
  if (request.schema !== 'artifact-inspection@1' || request.scope !== 'inspect' ||
      typeof request.projectId !== 'string' || !request.projectId ||
      requestText !== canonicalJson(request) || typeof request.artifactId !== 'string' ||
      typeof request.processVersion !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9.:@_-]{0,95}$/.test(request.processVersion)) deny();
  // Only the store may authorize a fresh selection. Never deserialize a handle.
  const selection = await store.select(request.artifactId as string);
  const row = store.selected(selection);
  const { payload, summary } = row;
  if (row.projectId !== request.projectId || summary.status !== 'complete' ||
      payload.format !== 'json' || payload.kind !== 'json' || payload.provenance.methodId !== request.methodId ||
      payload.provenance.methodVersion !== request.methodVersion ||
      canonicalJson(payload.source) !== canonicalJson(request.source) ||
      canonicalJson(payload.value) !== requestText ||
      await sha256Text(canonicalJson(row, 131072)) !== expectedRecordSHA256) deny();
  return Object.freeze({ schema:'artifact-inspection-receipt@1', scope:'inspect', requestSHA256:expectedRequestSHA256,
    recordSHA256:expectedRecordSHA256, artifactId:summary.id, authority:'none', replayAllowed:false, cacheAllowed:false });
}
