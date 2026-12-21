import type { ArtifactSummary, JsonRecord } from '../../../packages/contracts/generated/dtos.js';
import type { InPageAutomation } from '../../headless/src/automation.ts';
import { checkResultTransferPage, record, scientificViewLimits } from './scientific-view-data.ts';

const limit = 1000;
const encoder = new TextEncoder();
async function hash(text: string): Promise<string> {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(text)))].map(value => value.toString(16).padStart(2, '0')).join('');
}

/** Reads the bounded native export artifact used by the JSON console. */
export async function readResultTransfer(api: Pick<InPageAutomation, 'readArtifact'>, summary: ArtifactSummary): Promise<JsonRecord> {
  let text = '', offset = 0, bytes = 0, total: number | undefined;
  for (;;) {
    const page = await api.readArtifact({ runId: summary.runId, artifactId: summary.id, offset, limit });
    checkResultTransferPage(page, summary, offset, total);
    if (total === undefined) total = page.total;
    const row = page.rows[0];
    if (page.rows.length !== 1 || !record(row) || row.format !== 'json-text' || row.encoding !== 'utf-16'
      || typeof row.text !== 'string' || row.text.length > limit || !Number.isSafeInteger(row.nextOffset)
      || typeof row.nextOffset !== 'number' || row.nextOffset !== offset + row.text.length || row.nextOffset > total
      || (row.nextOffset <= offset && offset < total) || page.truncated !== (row.nextOffset < total)) {
      throw new Error('Native export chunk identity or count changed.');
    }
    bytes += encoder.encode(row.text).length;
    if (text.length + row.text.length > scientificViewLimits.exportBytes || bytes > scientificViewLimits.exportBytes) {
      throw new Error('Native export exceeds the 2 MiB transfer bound.');
    }
    text += row.text;
    if (!page.truncated) {
      if (row.nextOffset !== total) throw new Error('Native export chunk identity or count changed.');
      break;
    }
    offset = row.nextOffset;
  }
  const value: unknown = JSON.parse(text);
  if (!record(value) || value.format !== 'crystal-result-text' || value.version !== 1 || value.encoding !== 'utf-8'
    || typeof value.text !== 'string' || typeof value.filename !== 'string' || value.filename.length > 160
    || !['application/json', 'text/csv'].includes(String(value.mediaType)) || typeof value.bytes !== 'number'
    || value.bytes !== encoder.encode(value.text).length || value.bytes > scientificViewLimits.exportBytes
    || typeof value.sha256 !== 'string' || await hash(value.text) !== value.sha256) throw new Error('Native export transfer failed its exact text hash or byte check.');
  return value;
}
