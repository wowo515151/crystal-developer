import { inspectJson, type JsonLimits } from '../../contracts/src/json.ts';
export const importProfile = Object.freeze({ maxBytes: 2097152, maxLedgerBytes: 8388608, maxDepth: 40, maxNodes: 100000, maxRecords: 1000, maxHypotheses: 100, maxProperties: 128, maxArrayLength: 10000 });
export class ImportError extends Error {
  readonly code: 'VALIDATION_FAILED' | 'RESOURCE_LIMIT' | 'REVISION_CONFLICT' | 'DEPENDENCY_UNAVAILABLE' | 'UNSUPPORTED_CAPABILITY';
  readonly field: string;
  constructor(code: ImportError['code'], field: string) { super('Scientific import rejected: ' + code); this.name = 'ImportError'; this.code = code; this.field = field; }
}
export function fail(field: string, code: ImportError['code'] = 'VALIDATION_FAILED'): never { throw new ImportError(code, field); }
export function jsonLimits(maxBytes: number = importProfile.maxBytes): JsonLimits { return { maxBytes, maxDepth: importProfile.maxDepth, maxNodes: importProfile.maxNodes, maxArrayLength: importProfile.maxArrayLength, maxProperties: importProfile.maxProperties }; }
export function inspect(value: unknown): void { inspectJson(value, jsonLimits()); }
export function canonical(value: unknown): string { if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']'; if (value && typeof value === 'object') return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical((value as Record<string, unknown>)[key])).join(',') + '}'; return JSON.stringify(value) as string; }
export function copy<T>(value: T): T { inspect(value); return JSON.parse(JSON.stringify(value)) as T; }
export function freeze<T>(value: T): T { if (value && typeof value === 'object') { for (const child of Object.values(value)) freeze(child); Object.freeze(value); } return value; }
export function object(value: unknown, keys: readonly string[], optional: readonly string[] = []): Record<string, unknown> { if (!value || typeof value !== 'object' || Array.isArray(value)) fail('object'); const data = value as Record<string, unknown>; if (Object.keys(data).some(key => !keys.includes(key)) || keys.some(key => !optional.includes(key) && !Object.hasOwn(data, key))) fail('fields'); return data; }
export function text(value: unknown, field: string, max = 160): asserts value is string { if (typeof value !== 'string' || !value.trim() || value.length > max) fail(field); }
export function id(value: unknown): asserts value is string { text(value, 'id'); if (!/^[A-Za-z0-9][A-Za-z0-9:_.@/-]{0,159}$/.test(value)) fail('id'); }
export function hash(value: unknown): asserts value is string { if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) fail('hash'); }
export function list(value: unknown, max: number): asserts value is unknown[] { if (!Array.isArray(value)) fail('list'); if (value.length > max) fail('list', 'RESOURCE_LIMIT'); }
/** A lexical admission guard, followed by the actual JSON parser; never a source evaluator. */
function rejectNumberUnderflow(token: string): void {
  // Recognize only the JSON number grammar. Invalid tokens still go to
  // JSON.parse; Number alone would also accept non-JSON spellings.
  let i = token[0] === '-' ? 1 : 0, nonzeroMantissa = false;
  const digit = (c: string | undefined) => c !== undefined && c >= '0' && c <= '9';
  if (token[i] === '0') i++;
  else if (token[i] !== undefined && token[i] >= '1' && token[i] <= '9') {
    do { nonzeroMantissa ||= token[i] !== '0'; i++; } while (digit(token[i]));
  } else return;
  if (token[i] === '.') {
    i++; const start = i;
    while (digit(token[i])) { nonzeroMantissa ||= token[i] !== '0'; i++; }
    if (i === start) return;
  }
  if (token[i] === 'e' || token[i] === 'E') {
    i++; if (token[i] === '+' || token[i] === '-') i++;
    const start = i; while (digit(token[i])) i++; if (i === start) return;
  }
  if (i === token.length && nonzeroMantissa && Number(token) === 0) fail('json.numberUnderflow');
}
function lexicalBounds(text: string): void {
  const frames: { object: boolean; key: boolean; keys: Set<string>; values: number }[] = []; let nodes = 0;
  const value = () => { if (++nodes > importProfile.maxNodes) fail('json.nodes', 'RESOURCE_LIMIT'); const top = frames.at(-1); if (top && !top.object && ++top.values > importProfile.maxArrayLength) fail('json.array', 'RESOURCE_LIMIT'); };
  for (let i = 0; i < text.length;) {
    const c = text[i]; if (/\s/.test(c)) { i++; continue; }
    if (c === '{' || c === '[') { value(); frames.push({ object: c === '{', key: c === '{', keys: new Set(), values: 0 }); if (frames.length > importProfile.maxDepth) fail('json.depth', 'RESOURCE_LIMIT'); i++; continue; }
    if (c === '}' || c === ']') { if (!frames.pop()) fail('json'); i++; continue; }
    if (c === ',') { const top = frames.at(-1); if (top?.object) top.key = true; i++; continue; }
    if (c === ':') { i++; continue; }
    if (c === '"') {
      const start = i++; let closed = false;
      while (i < text.length) { if (text[i] === '\\') { i += 2; continue; } if (text[i++] === '"') { closed = true; break; } }
      if (!closed) fail('json.string');
      const top = frames.at(-1);
      if (top?.object && top.key) { let key: string; try { key = JSON.parse(text.slice(start, i)) as string; } catch { fail('json.key'); } if (top.keys.has(key)) fail('json.duplicateKey'); top.keys.add(key); top.key = false; if (top.keys.size > importProfile.maxProperties) fail('json.properties', 'RESOURCE_LIMIT'); }
      else value();
      continue;
    }
    value(); const start = i; do { i++; } while (i < text.length && !/[\s\[\]{},:"]/.test(text[i]));
    rejectNumberUnderflow(text.slice(start, i));
  }
}
export function parseJSON(text: string): unknown {
  if (typeof text !== 'string') fail('text'); if (text.length > importProfile.maxBytes) fail('text', 'RESOURCE_LIMIT');
  let bytes = 0;
  for (let i = 0; i < text.length; i++) { const code = text.charCodeAt(i); if (code < 128) bytes++; else if (code < 2048) bytes += 2; else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length && text.charCodeAt(i + 1) >= 0xdc00 && text.charCodeAt(i + 1) <= 0xdfff) { bytes += 4; i++; } else bytes += 3; if (bytes > importProfile.maxBytes) fail('text', 'RESOURCE_LIMIT'); }
  lexicalBounds(text);
  let value: unknown; try { value = JSON.parse(text); } catch { fail('json'); } inspect(value); return value;
}
