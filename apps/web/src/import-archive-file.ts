import type { ReadImportArchiveRequest, ReadImportArchiveResult } from '../../../packages/contracts/generated/dtos.js';

const maxBytes = 2_097_152;
const maxUTF16 = 2_097_152;
const chunkUTF16 = 65_536;

type ArchiveReader = (request: ReadImportArchiveRequest) => Promise<ReadImportArchiveResult>;
type DigestText = (text: string) => Promise<string>;

/** Read and verify the exact inert archive for the project that is still active. */
export async function readVerifiedImportArchive(
  read: ArchiveReader,
  projectId: string,
  currentProjectId: () => string | undefined,
  digestText: DigestText
): Promise<string> {
  let text = '';
  let offsetUTF16 = 0;
  let chunks = 0;
  let identity: Pick<ReadImportArchiveResult, 'projectId' | 'packageId' | 'sha256' | 'bytes' | 'totalUTF16'> | undefined;
  for (;;) {
    if (++chunks > 34) throw new Error('ARCHIVE_LIMIT');
    if (currentProjectId() !== projectId) throw new Error('ACTIVE_PROJECT_CHANGED');
    const response = await read({ offsetUTF16, limitUTF16: chunkUTF16,
      ...(identity ? { expectedSHA256: identity.sha256 } : {}) });
    if (currentProjectId() !== projectId) throw new Error('ACTIVE_PROJECT_CHANGED');
    if (response.trust !== 'inert-user-data' || typeof response.text !== 'string') throw new Error('INVALID_ARCHIVE_CHUNK');
    if (!identity) {
      if (response.projectId !== projectId || !Number.isSafeInteger(response.bytes) || response.bytes < 1 || response.bytes > maxBytes ||
          !Number.isSafeInteger(response.totalUTF16) || response.totalUTF16 < 1 || response.totalUTF16 > maxUTF16 ||
          typeof response.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(response.sha256)) {
        throw new Error('INVALID_ARCHIVE_IDENTITY');
      }
      identity = { projectId: response.projectId, packageId: response.packageId, sha256: response.sha256,
        bytes: response.bytes, totalUTF16: response.totalUTF16 };
    } else if (response.projectId !== identity.projectId || response.packageId !== identity.packageId ||
        response.sha256 !== identity.sha256 || response.bytes !== identity.bytes || response.totalUTF16 !== identity.totalUTF16) {
      throw new Error('ARCHIVE_IDENTITY_CHANGED');
    }
    const next = offsetUTF16 + response.text.length;
    if (response.offsetUTF16 !== offsetUTF16 || !Number.isSafeInteger(response.nextOffsetUTF16) || response.text.length > chunkUTF16 ||
        response.nextOffsetUTF16 !== next || next > identity.totalUTF16 ||
        response.complete !== (next === identity.totalUTF16) || (!response.complete && response.text.length === 0)) {
      throw new Error('INVALID_ARCHIVE_CHUNK');
    }
    text += response.text;
    if (text.length > identity.totalUTF16 || text.length > maxUTF16) throw new Error('ARCHIVE_LIMIT');
    if (response.complete) break;
    offsetUTF16 = next;
  }
  if (!identity || text.length !== identity.totalUTF16 || new TextEncoder().encode(text).length !== identity.bytes ||
      await digestText(text) !== identity.sha256) throw new Error('ARCHIVE_INTEGRITY_MISMATCH');
  if (currentProjectId() !== projectId) throw new Error('ACTIVE_PROJECT_CHANGED');
  return text;
}
