import type { ProjectServices, ProjectState, ProjectStore } from '../../../packages/projects/src/store.ts';
import { MemoryProjectBackend, ProjectStore as NativeProjectStore } from '../../../packages/projects/src/store.ts';
import { canonical, freeze } from '../../../packages/imports/src/json.ts';
import { researchPackageLimits, type ResearchPackageHash } from '../../../packages/projects/src/research-package.ts';
import {
  createProjectResearchPackage, inspectProjectResearchPackageArtifacts, restoreOwnedProjectResearchPackageInert,
  type CaptureRetainedRun, type InertPackageRestoreOptions, type NativePackageDeclarations,
} from './project-research-package.ts';

export const researchCampaignCustodyLimits = Object.freeze({ parts: 32, packageBytes: researchPackageLimits.bytes,
  totalBytes: 16 * 1024 * 1024, receiptBytes: 65536, runIds: 100, indexBytes: 262144 });
export type CampaignAvailability = 'included' | 'reference-only' | 'unavailable';
export type CampaignUnavailableReason = 'not-retained' | 'not-accessible' | 'rights-unresolved' | 'not-redistributable' | 'unsupported-format' | 'redacted';
export type CampaignExternalReceiptPin =
  | { availability: 'included'; id: string; version: string; text: string; sha256?: string | null; bytes?: number | null }
  | { availability: 'reference-only'; id: string; version: string; sha256: string; bytes: number }
  | { availability: 'unavailable'; id: string; version: string; unavailableReason: CampaignUnavailableReason };
export type CampaignPartRequest =
  | { availability: 'included'; projectId: string; declarations: NativePackageDeclarations }
  | { availability: 'reference-only'; projectId: string; sourceRunIds: string[]; sha256: string; bytes: number }
  | { availability: 'unavailable'; projectId: string; sourceRunIds: string[]; unavailableReason: CampaignUnavailableReason };
export interface ResearchCampaignCustodyRequest {
  campaignId: string; parts: CampaignPartRequest[]; externalReceipt: CampaignExternalReceiptPin;
}
interface CampaignPartIndex {
  ordinal: number; availability: CampaignAvailability; projectId: string; sourceRunIds: string[];
  packageId: string | null; projectRevisionHash: string | null; sha256: string | null; bytes: number | null;
  reference?: { sha256: string; bytes: number }; unavailableReason?: CampaignUnavailableReason;
}
interface CampaignIndex {
  schema: 1; format: 'crystal-research-campaign-index'; campaignId: string;
  externalReceipt: { availability: CampaignAvailability; id: string; version: string; sha256: string | null; bytes: number | null;
    unavailableReason?: CampaignUnavailableReason };
  parts: CampaignPartIndex[];
}
export interface ResearchCampaignCustodyBundle {
  format: 'crystal-research-campaign-custody'; schema: 1; index: CampaignIndex; indexSHA256: string;
  parts: { ordinal: number; text: string }[]; externalReceipt: CampaignExternalReceiptPin;
}
export interface VerifiedCampaignPart {
  ordinal: number; availability: CampaignAvailability; projectId: string; sourceRunIds: readonly string[];
  packageId: string | null; projectRevisionHash: string | null; sha256: string | null; bytes: number | null;
  state: 'verified-included' | 'verified-reference-only' | 'explicitly-unavailable';
  identityBasis: 'verified-package' | 'declared-only';
  reference?: { sha256: string; bytes: number };
  unavailableReason?: CampaignUnavailableReason;
}

const encoder = new TextEncoder(), hashPattern = /^[a-f0-9]{64}$/u, idPattern = /^[A-Za-z0-9][A-Za-z0-9_.:@/-]{0,159}$/u;
const unavailableReasons = new Set<CampaignUnavailableReason>(['not-retained', 'not-accessible', 'rights-unresolved', 'not-redistributable', 'unsupported-format', 'redacted']);
export class ResearchCampaignCustodyError extends Error {
  readonly code: 'CANCELLED' | 'VALIDATION_FAILED' | 'RESOURCE_LIMIT' | 'INTEGRITY_MISMATCH' | 'REVISION_CONFLICT' | 'REFERENCE_UNRESOLVED';
  constructor(code: ResearchCampaignCustodyError['code']) { super('Research campaign custody rejected: ' + code); this.name = 'ResearchCampaignCustodyError'; this.code = code; }
}
function fail(code: ResearchCampaignCustodyError['code'] = 'VALIDATION_FAILED'): never { throw new ResearchCampaignCustodyError(code); }
function plain(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value); return prototype === Object.prototype || prototype === null;
}
function snapshot(value: unknown, required: readonly string[], optional: readonly string[] = []): Record<string, unknown> {
  if (!plain(value)) fail();
  const keys = Reflect.ownKeys(value);
  if (keys.some(key => typeof key !== 'string' || !required.includes(key) && !optional.includes(key)) || required.some(key => !Object.hasOwn(value, key))) fail();
  const result: Record<string, unknown> = Object.create(null);
  for (const key of keys as string[]) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !descriptor.enumerable || !Object.hasOwn(descriptor, 'value')) fail();
    result[key] = descriptor.value;
  }
  return result;
}
function arraySnapshot(value: unknown, max: number): unknown[] {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype || value.length > max) fail(value?.length > max ? 'RESOURCE_LIMIT' : 'VALIDATION_FAILED');
  const keys = Reflect.ownKeys(value);
  if (keys.length !== value.length + 1 || keys.some(key => key !== 'length' && (typeof key !== 'string' || !/^(0|[1-9][0-9]*)$/u.test(key) || Number(key) >= value.length))) fail();
  const result: unknown[] = [];
  for (let i = 0; i < value.length; i++) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(i));
    if (!descriptor || !descriptor.enumerable || !Object.hasOwn(descriptor, 'value')) fail();
    result.push(descriptor.value);
  }
  return result;
}
function exactId(value: unknown): asserts value is string { if (typeof value !== 'string' || !idPattern.test(value)) fail(); }
function digest(value: unknown): asserts value is string { if (typeof value !== 'string' || !hashPattern.test(value)) fail(); }
function utf8Bytes(value: string): number { return encoder.encode(value).byteLength; }
function asError(error: unknown): never {
  const descriptor = error && typeof error === 'object' ? Object.getOwnPropertyDescriptor(error, 'code') : undefined;
  const code = descriptor && Object.hasOwn(descriptor, 'value') ? descriptor.value : undefined;
  if (code === 'CANCELLED' || code === 'RESOURCE_LIMIT' || code === 'INTEGRITY_MISMATCH' || code === 'REVISION_CONFLICT' || code === 'REFERENCE_UNRESOLVED') fail(code);
  fail('VALIDATION_FAILED');
}
function normalizeReceipt(raw: unknown): { pin: CampaignIndex['externalReceipt']; value: CampaignExternalReceiptPin } {
  if (!plain(raw)) fail();
  const availability = (raw as Record<string, unknown>).availability;
  if (availability === 'included') {
    const item = snapshot(raw, ['availability', 'id', 'version', 'text'], ['sha256', 'bytes']); exactId(item.id);
    if (typeof item.version !== 'string' || !item.version.length || item.version.length > 160 || typeof item.text !== 'string') fail();
    const bytes = utf8Bytes(item.text); if (bytes < 1 || bytes > researchCampaignCustodyLimits.receiptBytes) fail('RESOURCE_LIMIT');
    if (item.bytes !== undefined && item.bytes !== null && item.bytes !== bytes || item.sha256 !== undefined && item.sha256 !== null && typeof item.sha256 !== 'string') fail('INTEGRITY_MISMATCH');
    if (typeof item.sha256 === 'string') digest(item.sha256);
    return { pin: { availability, id: item.id, version: item.version, sha256: null, bytes: null },
      value: { availability, id: item.id, version: item.version, sha256: typeof item.sha256 === 'string' ? item.sha256 : '', bytes, text: item.text } };
  }
  if (availability === 'reference-only') {
    const item = snapshot(raw, ['availability', 'id', 'version', 'sha256', 'bytes']); exactId(item.id); digest(item.sha256);
    if (typeof item.version !== 'string' || !item.version.length || item.version.length > 160 || !Number.isSafeInteger(item.bytes)
      || (item.bytes as number) < 1 || (item.bytes as number) > researchCampaignCustodyLimits.receiptBytes) fail();
    return { pin: { availability, id: item.id, version: item.version, sha256: item.sha256, bytes: item.bytes as number },
      value: { availability, id: item.id, version: item.version, sha256: item.sha256, bytes: item.bytes as number } };
  }
  if (availability === 'unavailable') {
    const item = snapshot(raw, ['availability', 'id', 'version', 'unavailableReason'], ['sha256', 'bytes']); exactId(item.id);
    if (typeof item.version !== 'string' || !item.version.length || item.version.length > 160 || !unavailableReasons.has(item.unavailableReason as CampaignUnavailableReason)
      || item.sha256 !== undefined && item.sha256 !== null || item.bytes !== undefined && item.bytes !== null) fail();
    return { pin: { availability, id: item.id, version: item.version, sha256: null, bytes: null, unavailableReason: item.unavailableReason as CampaignUnavailableReason },
      value: { availability, id: item.id, version: item.version, sha256: null, bytes: null, unavailableReason: item.unavailableReason as CampaignUnavailableReason } };
  }
  return fail();
}
function normalizedIncludedReceipt(receipt: Extract<CampaignExternalReceiptPin, { availability: 'included' }>, hash: string): CampaignExternalReceiptPin {
  return { availability: 'included', id: receipt.id, version: receipt.version, sha256: hash, bytes: receipt.bytes, text: receipt.text };
}
function safeRunIds(value: unknown): string[] {
  const rows = arraySnapshot(value, researchCampaignCustodyLimits.runIds); const seen = new Set<string>();
  for (const row of rows) { exactId(row); if (seen.has(row)) fail(); seen.add(row); }
  return rows as string[];
}
function captureDeclarations(raw: unknown): NativePackageDeclarations {
  const item = snapshot(raw, ['packageId', 'createdAt', 'producer'], ['runtime', 'dependencyInventory']);
  const producer = snapshot(item.producer, ['id', 'version']);
  let runtime: NativePackageDeclarations['runtime'];
  if (item.runtime === null) runtime = null;
  else if (item.runtime !== undefined) runtime = snapshot(item.runtime, ['id', 'version', 'sha256']) as unknown as NativePackageDeclarations['runtime'];
  const dependencyInventory = item.dependencyInventory;
  if (dependencyInventory !== undefined && !['complete', 'incomplete', 'unknown'].includes(String(dependencyInventory))) fail();
  return { packageId: item.packageId as string, createdAt: item.createdAt as string,
    producer: { id: producer.id as string, version: producer.version as string },
    ...(item.runtime !== undefined ? { runtime } : {}),
    ...(dependencyInventory !== undefined ? { dependencyInventory: dependencyInventory as NativePackageDeclarations['dependencyInventory'] } : {}) };
}
function capturePartRequest(raw: unknown): CampaignPartRequest {
  if (!plain(raw)) fail(); const availability = (raw as Record<string, unknown>).availability;
  if (availability === 'included') {
    const item = snapshot(raw, ['availability', 'projectId', 'declarations']); exactId(item.projectId);
    return { availability, projectId: item.projectId, declarations: captureDeclarations(item.declarations) };
  }
  if (availability === 'reference-only') {
    const item = snapshot(raw, ['availability', 'projectId', 'sourceRunIds', 'sha256', 'bytes']); exactId(item.projectId); digest(item.sha256);
    if (!Number.isSafeInteger(item.bytes) || (item.bytes as number) < 1 || (item.bytes as number) > researchCampaignCustodyLimits.packageBytes) fail();
    return { availability, projectId: item.projectId, sourceRunIds: safeRunIds(item.sourceRunIds), sha256: item.sha256, bytes: item.bytes as number };
  }
  if (availability === 'unavailable') {
    const item = snapshot(raw, ['availability', 'projectId', 'sourceRunIds', 'unavailableReason']); exactId(item.projectId);
    if (!unavailableReasons.has(item.unavailableReason as CampaignUnavailableReason)) fail();
    return { availability, projectId: item.projectId, sourceRunIds: safeRunIds(item.sourceRunIds), unavailableReason: item.unavailableReason as CampaignUnavailableReason };
  }
  return fail();
}
function canonicalIndex(index: CampaignIndex): string { return canonical(index); }

async function inspectPackage(text: unknown, services: ProjectServices, hashText: ResearchPackageHash) {
  if (typeof text !== 'string') fail();
  const bytes = utf8Bytes(text); if (bytes < 1 || bytes > researchCampaignCustodyLimits.packageBytes) fail('RESOURCE_LIMIT');
  const inspected = await inspectProjectResearchPackageArtifacts(text, services, hashText);
  const project = inspected.original;
  return { manifest: inspected.manifest, project, projectId: project.id,
    projectRevisionHash: project.revisions.at(-1)!.hash, sourceRunIds: project.runs.map(run => run.runId), bytes };
}

/** Export one ordinary inert research package per included project and seal only their small ordered index. */
export async function createResearchCampaignCustody(store: ProjectStore, raw: unknown, hashText: ResearchPackageHash,
  captureRetainedRun?: CaptureRetainedRun): Promise<ResearchCampaignCustodyBundle> {
  try {
    const request = snapshot(raw, ['campaignId', 'parts', 'externalReceipt']); exactId(request.campaignId);
    const requested = arraySnapshot(request.parts, researchCampaignCustodyLimits.parts)
      .map(capturePartRequest);
    if (!requested.length) fail();
    const receipt = normalizeReceipt(request.externalReceipt);
    const partIndexes: CampaignPartIndex[] = [], texts: { ordinal: number; text: string }[] = [], projectIds = new Set<string>(), packageIds = new Set<string>(), packageDigests = new Set<string>();
    let totalBytes = 0;
    for (let ordinal = 0; ordinal < requested.length; ordinal++) {
      const rawPart = requested[ordinal];
      const availability = rawPart.availability, projectId = rawPart.projectId;
      if (projectIds.has(projectId)) fail(); projectIds.add(projectId);
      if (availability === 'included') {
        const sealed = await createProjectResearchPackage(store, projectId, rawPart.declarations,
          hashText, captureRetainedRun);
        const inspected = await inspectPackage(sealed.text, store.services, hashText);
        if (inspected.projectId !== projectId || packageIds.has(inspected.manifest.packageId)) fail();
        const sha256 = await hashText(sealed.text); digest(sha256);
        if (packageDigests.has(sha256)) fail(); packageDigests.add(sha256); packageIds.add(inspected.manifest.packageId);
        totalBytes += inspected.bytes; if (totalBytes > researchCampaignCustodyLimits.totalBytes) fail('RESOURCE_LIMIT');
        partIndexes.push({ ordinal, availability, projectId, sourceRunIds: inspected.sourceRunIds, packageId: inspected.manifest.packageId,
          projectRevisionHash: inspected.projectRevisionHash, sha256, bytes: inspected.bytes });
        texts.push({ ordinal, text: sealed.text });
      } else if (availability === 'reference-only') {
        partIndexes.push({ ordinal, availability, projectId, sourceRunIds: rawPart.sourceRunIds, packageId: null, projectRevisionHash: null, sha256: null, bytes: null,
          reference: { sha256: rawPart.sha256, bytes: rawPart.bytes } });
      } else if (availability === 'unavailable') {
        partIndexes.push({ ordinal, availability, projectId, sourceRunIds: rawPart.sourceRunIds, packageId: null, projectRevisionHash: null, sha256: null, bytes: null,
          unavailableReason: rawPart.unavailableReason });
      } else fail();
    }
    let externalReceipt = receipt.value;
    if (externalReceipt.availability === 'included') {
      const sha256 = await hashText(externalReceipt.text!); digest(sha256); externalReceipt = normalizedIncludedReceipt(externalReceipt, sha256);
      if (receipt.value.sha256 && receipt.value.sha256 !== sha256) fail('INTEGRITY_MISMATCH');
      totalBytes += externalReceipt.bytes!; if (totalBytes > researchCampaignCustodyLimits.totalBytes) fail('RESOURCE_LIMIT');
    }
    const index: CampaignIndex = { schema: 1, format: 'crystal-research-campaign-index', campaignId: request.campaignId,
      externalReceipt: { ...receipt.pin, ...(externalReceipt.availability === 'included' ? { sha256: externalReceipt.sha256, bytes: externalReceipt.bytes } : {}) }, parts: partIndexes };
    const indexText = canonicalIndex(index); if (utf8Bytes(indexText) > researchCampaignCustodyLimits.indexBytes) fail('RESOURCE_LIMIT');
    const indexSHA256 = await hashText(indexText); digest(indexSHA256);
    return freeze({ format: 'crystal-research-campaign-custody', schema: 1 as const, index, indexSHA256,
      parts: texts, externalReceipt });
  } catch (error) { if (error instanceof ResearchCampaignCustodyError) throw error; asError(error); }
}

function captureIndex(raw: unknown): CampaignIndex {
  const indexRaw = snapshot(raw, ['schema', 'format', 'campaignId', 'externalReceipt', 'parts']);
  if (indexRaw.schema !== 1 || indexRaw.format !== 'crystal-research-campaign-index') fail(); exactId(indexRaw.campaignId);
  const indexedParts = arraySnapshot(indexRaw.parts, researchCampaignCustodyLimits.parts);
  if (!indexedParts.length) fail();
  const index: CampaignIndex = { schema: 1, format: 'crystal-research-campaign-index', campaignId: indexRaw.campaignId,
    externalReceipt: snapshot(indexRaw.externalReceipt, ['availability', 'id', 'version', 'sha256', 'bytes'], ['unavailableReason']) as unknown as CampaignIndex['externalReceipt'],
    parts: indexedParts.map((row, ordinal) => {
      if (!plain(row)) fail(); const availability = (row as Record<string, unknown>).availability;
      const common = snapshot(row, ['ordinal', 'availability', 'projectId', 'sourceRunIds', 'packageId', 'projectRevisionHash', 'sha256', 'bytes'],
        availability === 'reference-only' ? ['reference'] : availability === 'unavailable' ? ['unavailableReason'] : []);
      if (common.ordinal !== ordinal || !['included', 'reference-only', 'unavailable'].includes(String(availability))) fail();
      exactId(common.projectId); const sourceRunIds = safeRunIds(common.sourceRunIds);
      if (availability === 'included') {
        exactId(common.packageId); digest(common.projectRevisionHash); digest(common.sha256);
        if (!Number.isSafeInteger(common.bytes) || (common.bytes as number) < 1 || (common.bytes as number) > researchCampaignCustodyLimits.packageBytes) fail();
        return { ordinal, availability, projectId: common.projectId as string, sourceRunIds, packageId: common.packageId as string,
          projectRevisionHash: common.projectRevisionHash as string, sha256: common.sha256 as string, bytes: common.bytes as number };
      }
      if (common.packageId !== null || common.projectRevisionHash !== null || common.sha256 !== null || common.bytes !== null) fail();
      if (availability === 'reference-only') {
        const ref = snapshot(common.reference, ['sha256', 'bytes']); digest(ref.sha256);
        if (!Number.isSafeInteger(ref.bytes) || (ref.bytes as number) < 1 || (ref.bytes as number) > researchCampaignCustodyLimits.packageBytes) fail();
        return { ordinal, availability, projectId: common.projectId as string, sourceRunIds, packageId: null, projectRevisionHash: null,
          sha256: null, bytes: null, reference: { sha256: ref.sha256 as string, bytes: ref.bytes as number } };
      }
      if (!unavailableReasons.has(common.unavailableReason as CampaignUnavailableReason)) fail();
      return { ordinal, availability, projectId: common.projectId as string, sourceRunIds, packageId: null, projectRevisionHash: null,
        sha256: null, bytes: null, unavailableReason: common.unavailableReason as CampaignUnavailableReason };
    }) };
  const receiptPin = snapshot(index.externalReceipt, ['availability', 'id', 'version', 'sha256', 'bytes'], ['unavailableReason']);
  if (!['included', 'reference-only', 'unavailable'].includes(String(receiptPin.availability))) fail(); exactId(receiptPin.id);
  if (typeof receiptPin.version !== 'string' || !receiptPin.version.length || receiptPin.version.length > 160) fail();
  if (receiptPin.availability === 'included' || receiptPin.availability === 'reference-only') {
    digest(receiptPin.sha256);
    if (!Number.isSafeInteger(receiptPin.bytes) || (receiptPin.bytes as number) < 1 || (receiptPin.bytes as number) > researchCampaignCustodyLimits.receiptBytes) fail();
    if (receiptPin.availability === 'included' && Object.hasOwn(receiptPin, 'unavailableReason')) fail();
  } else if (receiptPin.sha256 !== null || receiptPin.bytes !== null || !unavailableReasons.has(receiptPin.unavailableReason as CampaignUnavailableReason)) fail();
  if (receiptPin.availability !== 'unavailable' && Object.hasOwn(receiptPin, 'unavailableReason')) fail();
  const projectIds = new Set<string>(), packageIds = new Set<string>(), contentDigests = new Set<string>();
  let includedBytes = receiptPin.availability === 'included' ? receiptPin.bytes as number : 0;
  for (const row of index.parts) {
    if (projectIds.has(row.projectId)) fail(); projectIds.add(row.projectId);
    const packageId = row.packageId ?? (row.availability === 'reference-only' ? 'reference:' + row.reference!.sha256 : null);
    const contentDigest = row.sha256 ?? row.reference?.sha256;
    if (packageId && packageIds.has(packageId) || contentDigest && contentDigests.has(contentDigest)) fail();
    if (packageId) packageIds.add(packageId); if (contentDigest) contentDigests.add(contentDigest);
    if (row.availability === 'included') includedBytes += row.bytes!;
    if (includedBytes > researchCampaignCustodyLimits.totalBytes) fail('RESOURCE_LIMIT');
  }
  return index;
}
function captureBundle(raw: unknown) {
  const bundle = snapshot(raw, ['format', 'schema', 'index', 'indexSHA256', 'parts', 'externalReceipt']);
  if (bundle.format !== 'crystal-research-campaign-custody' || bundle.schema !== 1) fail(); digest(bundle.indexSHA256);
  const index = captureIndex(bundle.index), parts = arraySnapshot(bundle.parts, researchCampaignCustodyLimits.parts)
    .map(part => snapshot(part, ['ordinal', 'text']));
  const receipt = normalizeReceipt(bundle.externalReceipt);
  const capturedBundle = { format: 'crystal-research-campaign-custody' as const, schema: 1 as const,
    index, indexSHA256: bundle.indexSHA256 as string, parts, externalReceipt: receipt.value };
  return { bundle: capturedBundle, index, parts, receipt };
}

async function inspectIncludedPart(ordinal: number, text: string, row: CampaignPartIndex, services: ProjectServices, hashText: ResearchPackageHash) {
  if (ordinal !== row.ordinal || typeof text !== 'string') fail();
  const bytes = utf8Bytes(text); if (bytes !== row.bytes || bytes > researchCampaignCustodyLimits.packageBytes) fail('INTEGRITY_MISMATCH');
  const sha256 = await hashText(text); if (sha256 !== row.sha256) fail('INTEGRITY_MISMATCH');
  const inspected = await inspectPackage(text, services, hashText);
  if (inspected.projectId !== row.projectId || inspected.manifest.packageId !== row.packageId || inspected.projectRevisionHash !== row.projectRevisionHash
    || canonical(inspected.sourceRunIds) !== canonical(row.sourceRunIds)) fail('INTEGRITY_MISMATCH');
  return { ordinal, availability: 'included' as const, projectId: row.projectId, sourceRunIds: inspected.sourceRunIds,
    packageId: inspected.manifest.packageId, projectRevisionHash: inspected.projectRevisionHash, sha256, bytes,
    state: 'verified-included' as const, identityBasis: 'verified-package' as const };
}

export async function inspectResearchCampaignCustodyPart(rawIndex: unknown, expectedIndexSHA256: string, rawPart: unknown,
  services: ProjectServices, hashText: ResearchPackageHash, signal?: AbortSignal) {
  try {
    if (signal?.aborted) fail('CANCELLED');
    digest(expectedIndexSHA256);
    const wrapper = snapshot(rawPart, ['ordinal', 'text']);
    if (!Number.isSafeInteger(wrapper.ordinal) || typeof wrapper.text !== 'string') fail();
    const index = captureIndex(rawIndex);
    const indexText = canonicalIndex(index);
    if (utf8Bytes(indexText) > researchCampaignCustodyLimits.indexBytes) fail('RESOURCE_LIMIT');
    if (await hashText(indexText) !== expectedIndexSHA256) fail('INTEGRITY_MISMATCH');
    if (signal?.aborted) fail('CANCELLED');
    const row = index.parts[wrapper.ordinal as number];
    if (!row || row.availability !== 'included') fail();
    const inspected = await inspectIncludedPart(wrapper.ordinal as number, wrapper.text, row, services, hashText);
    if (signal?.aborted) fail('CANCELLED');
    return freeze(inspected);
  } catch (error) { if (error instanceof ResearchCampaignCustodyError) throw error; asError(error); }
}

/** Validate a bounded index before incremental review; returns pins only, never package bodies. */
export async function inspectResearchCampaignCustodyIndex(rawIndex: unknown, expectedIndexSHA256: string,
  hashText: ResearchPackageHash) {
  try {
    digest(expectedIndexSHA256);
    const index = captureIndex(rawIndex), indexText = canonicalIndex(index);
    if (utf8Bytes(indexText) > researchCampaignCustodyLimits.indexBytes) fail('RESOURCE_LIMIT');
    if (await hashText(indexText) !== expectedIndexSHA256) fail('INTEGRITY_MISMATCH');
    return freeze({ campaignId: index.campaignId, indexSHA256: expectedIndexSHA256,
      externalReceipt: index.externalReceipt, parts: index.parts,
      trust: 'validated-index-only' as const, authority: 'none' as const, scientificQualification: 'not-assessed' as const });
  } catch (error) { if (error instanceof ResearchCampaignCustodyError) throw error; asError(error); }
}

/** Check the external receipt pin independently without retaining the text after this call. */
export async function inspectResearchCampaignCustodyReceipt(rawIndex: unknown, expectedIndexSHA256: string,
  rawReceiptText: unknown, hashText: ResearchPackageHash) {
  const checked = await inspectResearchCampaignCustodyIndex(rawIndex, expectedIndexSHA256, hashText);
  const pin = checked.externalReceipt;
  if (pin.availability !== 'included') return freeze({ availability: pin.availability, id: pin.id, version: pin.version,
    sha256: pin.sha256, bytes: pin.bytes, ...(pin.availability === 'unavailable' ? { unavailableReason: pin.unavailableReason } : {}),
    state: pin.availability === 'unavailable' ? 'explicitly-unavailable' as const : 'verified-reference-only' as const });
  if (typeof rawReceiptText !== 'string') fail('REFERENCE_UNRESOLVED');
  const bytes = utf8Bytes(rawReceiptText);
  if (bytes !== pin.bytes || bytes > researchCampaignCustodyLimits.receiptBytes || await hashText(rawReceiptText) !== pin.sha256) fail('INTEGRITY_MISMATCH');
  return freeze({ availability: pin.availability, id: pin.id, version: pin.version, sha256: pin.sha256, bytes,
    state: 'verified-included' as const });
}

async function inspectCapturedCampaign(captured: ReturnType<typeof captureBundle>, services: ProjectServices, hashText: ResearchPackageHash) {
    const { bundle, index, parts, receipt } = captured;
    const indexText = canonicalIndex(index); if (utf8Bytes(indexText) > researchCampaignCustodyLimits.indexBytes) fail('RESOURCE_LIMIT');
    if (await hashText(indexText) !== bundle.indexSHA256) fail('INTEGRITY_MISMATCH');
    const uniqueProjects = new Set<string>(), uniquePackages = new Set<string>(), uniqueDigests = new Set<string>();
    let totalBytes = 0;
    for (const row of index.parts) {
      if (uniqueProjects.has(row.projectId)) fail(); uniqueProjects.add(row.projectId);
      if (row.availability === 'included') {
        if (uniquePackages.has(row.packageId!) || uniqueDigests.has(row.sha256!)) fail();
        uniquePackages.add(row.packageId!); uniqueDigests.add(row.sha256!); totalBytes += row.bytes!;
        if (totalBytes > researchCampaignCustodyLimits.totalBytes) fail('RESOURCE_LIMIT');
      }
    }
    const included = index.parts.filter(row => row.availability === 'included');
    if (parts.length !== included.length) fail('INTEGRITY_MISMATCH');
    const verified: Awaited<ReturnType<typeof inspectIncludedPart>>[] = [];
    for (let i = 0; i < parts.length; i++) {
      const part = snapshot(parts[i], ['ordinal', 'text']);
      if (part.ordinal !== included[i].ordinal) fail('INTEGRITY_MISMATCH');
      verified.push(await inspectIncludedPart(part.ordinal as number, part.text as string, included[i], services, hashText));
    }
    const receiptRaw = snapshot(bundle.externalReceipt, receipt.value.availability === 'included'
      ? ['availability', 'id', 'version', 'sha256', 'bytes', 'text']
      : receipt.value.availability === 'reference-only' ? ['availability', 'id', 'version', 'sha256', 'bytes'] : ['availability', 'id', 'version', 'sha256', 'bytes', 'unavailableReason']);
    if (receiptRaw.availability !== index.externalReceipt.availability || receiptRaw.id !== index.externalReceipt.id || receiptRaw.version !== index.externalReceipt.version) fail();
    let receiptSHA256: string | null = receipt.value.availability === 'unavailable' ? null : receipt.value.sha256 ?? null;
    let receiptBytes: number | null = receipt.value.availability === 'unavailable' ? null : receipt.value.bytes;
    if (receipt.value.availability === 'included') {
      const text = receipt.value.text!, bytes = utf8Bytes(text), sha256 = await hashText(text);
      if (receiptRaw.bytes !== bytes || receiptRaw.sha256 !== sha256 || index.externalReceipt.bytes !== bytes || index.externalReceipt.sha256 !== sha256) fail('INTEGRITY_MISMATCH');
      totalBytes += bytes; receiptSHA256 = sha256; receiptBytes = bytes;
    } else if (canonical(receipt.pin) !== canonical(index.externalReceipt)) fail('INTEGRITY_MISMATCH');
    if (totalBytes > researchCampaignCustodyLimits.totalBytes) fail('RESOURCE_LIMIT');
    const states: VerifiedCampaignPart[] = index.parts.map(row => row.availability === 'included'
      ? verified.find(item => item.ordinal === row.ordinal)!
      : row.availability === 'reference-only'
        ? { ordinal: row.ordinal, availability: row.availability, projectId: row.projectId, sourceRunIds: row.sourceRunIds,
          packageId: null, projectRevisionHash: null, sha256: null, bytes: null, state: 'verified-reference-only', identityBasis: 'declared-only', reference: row.reference }
        : { ordinal: row.ordinal, availability: row.availability, projectId: row.projectId, sourceRunIds: row.sourceRunIds,
          packageId: null, projectRevisionHash: null, sha256: null, bytes: null, state: 'explicitly-unavailable', identityBasis: 'declared-only', unavailableReason: row.unavailableReason });
    return freeze({ campaignId: index.campaignId, indexSHA256: bundle.indexSHA256, parts: states,
      externalReceipt: { availability: receipt.value.availability, id: receipt.value.id, version: receipt.value.version,
        sha256: receiptSHA256, bytes: receiptBytes, ...(receipt.value.availability === 'unavailable' ? { unavailableReason: receipt.value.unavailableReason } : {}) },
      trust: 'validated-inert-data' as const, authority: 'none' as const, scientificQualification: 'not-assessed' as const,
      imported: false as const, totalIncludedBytes: totalBytes });
}

/** Verify each small package independently against a digest-pinned ordered index. No giant package text is built. */
export async function inspectResearchCampaignCustody(raw: unknown, services: ProjectServices, hashText: ResearchPackageHash) {
  try { return await inspectCapturedCampaign(captureBundle(raw), services, hashText); }
  catch (error) { if (error instanceof ResearchCampaignCustodyError) throw error; asError(error); }
}

/** Existing package restore runs only inside a fresh memory store. A failed part discards the whole staging result. */
export async function restoreResearchCampaignCustodyInert(raw: unknown, services: ProjectServices, hashText: ResearchPackageHash,
  signal: AbortSignal = new AbortController().signal) {
  const captured = captureBundle(raw);
  const inspected = await inspectCapturedCampaign(captured, services, hashText);
  if (signal.aborted) fail('CANCELLED');
  const included = captured.index.parts.filter(row => row.availability === 'included');
  const stage = new NativeProjectStore(new MemoryProjectBackend(), services), restored: ProjectState[] = [];
  for (const row of included) {
    const text = captured.parts.find(part => part.ordinal === row.ordinal)!.text;
    const packageData = await inspectProjectResearchPackageArtifacts(text, services, hashText);
    const latest = packageData.original.revisions.at(-1)!.document;
    const options: InertPackageRestoreOptions = { newProjectId: row.projectId, packs: latest.packs, input: latest.input, signal };
    const result = await restoreOwnedProjectResearchPackageInert(stage, text, options, hashText);
    if (result.state.project.id !== row.projectId || result.state.project.runs.map(run => run.runId).join('\0') !== row.sourceRunIds.join('\0')) fail('INTEGRITY_MISMATCH');
    restored.push(result.state);
  }
  return freeze({ campaignId: inspected.campaignId, indexSHA256: inspected.indexSHA256,
    parts: inspected.parts, stagedProjects: restored, importedInert: true as const, persisted: false as const,
    executed: false as const, replayPerformed: false as const, authority: 'none' as const,
    scientificQualification: 'not-assessed' as const });
}
