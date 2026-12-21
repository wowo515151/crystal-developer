import { inspectJson } from '../../contracts/src/json.ts';
import type { JsonRecord, JsonValue } from '../../contracts/generated/dtos.js';

export interface CsvColumn { readonly field: string; readonly label: string; readonly kind: 'text' | 'number' | 'decimal' | 'json' }
export interface CsvColumnPresence { readonly field: string; readonly absentPathCount: number; readonly explicitNullCount: number }
export interface CsvPresentation {
  readonly text: string;
  readonly manifest: { readonly schema: 1; readonly format: 'csv-presentation'; readonly encoding: 'UTF-8'; readonly lineEnding: 'CRLF';
    readonly rows: number; readonly columns: readonly CsvColumn[]; readonly columnPresence: readonly CsvColumnPresence[]; readonly neutralizedTextCells: number;
    readonly neutralizedHeaders: number; readonly escaping: 'RFC4180 quoting plus tab-prefixed formula-like text';
    readonly authoritativeData: 'Original immutable JSON; CSV escaping does not modify raw records or decimal strings' };
}
export const csvLimits = Object.freeze({ rows: 10000, columns: 64, bytes: 2097152 });
export class CsvExportError extends Error { constructor(message: string) { super(message); this.name = 'CsvExportError'; } }
const decimal = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/;
function field(row: JsonRecord, key: string): JsonValue | undefined {
  if (Object.hasOwn(row, key)) return row[key];
  let value: JsonValue | undefined = row;
  for (const part of key.split('.')) {
    if (!value || typeof value !== 'object' || Array.isArray(value) || !Object.hasOwn(value, part)) return undefined;
    value = value[part];
  }
  return value;
}
function quoted(text: string): string { return '"' + text.replaceAll('"', '""') + '"'; }
function safeText(text: string): { text: string; escaped: boolean } {
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(text)) throw new CsvExportError('CSV cannot represent these text control characters; use authoritative JSON.');
  const escaped = /^[\s]*[=+\-@＝＋－＠]/u.test(text);
  return { text: escaped ? '\t' + text : text, escaped };
}

/** Bounded presentation only. Schema-selected decimals remain exact financial lexemes. */
export function csvPresentation(rows: readonly JsonRecord[], columns: readonly CsvColumn[]): CsvPresentation {
  inspectJson(rows, { maxBytes: csvLimits.bytes, maxArrayLength: csvLimits.rows, maxDepth: 64, maxNodes: 100000 });
  inspectJson(columns, { maxBytes: 65536, maxArrayLength: csvLimits.columns, maxDepth: 4, maxNodes: 1024 });
  if (!columns.length || columns.length > csvLimits.columns) throw new CsvExportError('CSV needs one to64 declared columns.');
  const fields = new Set<string>();
  for (const column of columns) {
    if (typeof column.field !== 'string' || !column.field.length || column.field.length > 256 || column.field.split('.').some(part => ['constructor', 'prototype', '__proto__'].includes(part)) || fields.has(column.field)) throw new CsvExportError('CSV fields must be distinct bounded record paths.');
    if (typeof column.label !== 'string' || column.label.length > 512 || !['text', 'number', 'decimal', 'json'].includes(column.kind)) throw new CsvExportError('Invalid CSV column declaration.');
    fields.add(column.field);
  }
  let textCells = 0, headers = 0, bytes = 0;
  const columnPresence = columns.map(column => ({ field: column.field, absentPathCount: 0, explicitNullCount: 0 }));
  const lines: string[] = [];
  const encoder = new TextEncoder();
  const append = (valueAt: (index: number) => string) => {
    const parts: string[] = [];
    const addPart = (part: string) => {
      const size = encoder.encode(part).byteLength;
      if (size > csvLimits.bytes - bytes) throw new CsvExportError('CSV exceeds the2MiB export bound; use bounded immutable JSON pages.');
      bytes += size; parts.push(part);
    };
    for (let index = 0; index < columns.length; index++) {
      if (index) addPart(',');
      addPart(quoted(valueAt(index)));
    }
    addPart('\r\n');
    lines.push(parts.join(''));
  };
  append(index => { const result = safeText(columns[index].label); headers += Number(result.escaped); return result.text; });
  for (const row of rows) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) throw new CsvExportError('CSV requires record rows.');
    append(index => {
      const column = columns[index];
      const value = field(row, column.field);
      if (value === undefined) columnPresence[index].absentPathCount++;
      else if (value === null) columnPresence[index].explicitNullCount++;
      if (value === undefined || value === null) return '';
      if (column.kind === 'decimal') {
        if (typeof value !== 'string' || value.length > 256 || !decimal.test(value)) throw new CsvExportError('A declared decimal field is not an exact ordinary decimal string.');
        return value;
      }
      if (column.kind === 'number') {
        if (typeof value !== 'number' || !Number.isFinite(value)) throw new CsvExportError('A declared numeric field is not a finite number.');
        return Object.is(value, -0) ? '-0' : String(value);
      }
      const raw = column.kind === 'json' ? JSON.stringify(value) : typeof value === 'string' ? value : JSON.stringify(value);
      const result = safeText(raw); textCells += Number(result.escaped); return result.text;
    });
  }
  return Object.freeze({ text: lines.join(''), manifest: Object.freeze({ schema: 1, format: 'csv-presentation', encoding: 'UTF-8', lineEnding: 'CRLF',
    rows: rows.length, columns: Object.freeze(columns.map(column => Object.freeze({ ...column }))),
    columnPresence: Object.freeze(columnPresence.map(column => Object.freeze(column))), neutralizedTextCells: textCells, neutralizedHeaders: headers,
    escaping: 'RFC4180 quoting plus tab-prefixed formula-like text', authoritativeData: 'Original immutable JSON; CSV escaping does not modify raw records or decimal strings' }) });
}
