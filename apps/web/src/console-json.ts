import { inspectJson } from '../../../packages/contracts/src/json.ts';
import { limits } from '../../headless/src/automation-profile.mjs';
import type { AutomationResponse } from '../../headless/src/automation.ts';

export const consoleLimits = Object.freeze({ requestBytes: limits.responseBytes, responseBytes: limits.responseBytes + 8192,
  responseTextBytes: 2 * 1024 * 1024, depth: 64, nodes: 100000, arrayLength: 10000, properties: 1024 });
export class ConsoleJSONError extends Error {
  readonly code: 'INVALID_REQUEST' | 'RESOURCE_LIMIT' | 'SERIALIZATION_INVALID';
  constructor(code: ConsoleJSONError['code'], message: string) { super(message); this.name = 'ConsoleJSONError'; this.code = code; }
}

/** Reject ambiguous duplicate names and excessive nesting before allocating JSON objects. */
export function parseConsoleJSON(text: string): unknown {
  const invalid = () => { throw new ConsoleJSONError('INVALID_REQUEST', 'Enter one valid JSON request, without duplicate object names.'); };
  const limited = () => { throw new ConsoleJSONError('RESOURCE_LIMIT', 'The JSON request exceeds the declared console bounds.'); };
  if (text.length > consoleLimits.requestBytes || new TextEncoder().encode(text).length > consoleLimits.requestBytes) limited();
  let index = 0, nodes = 0;
  const number = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
  const whitespace = () => { while (index < text.length && /[\x20\t\r\n]/.test(text[index])) index++; };
  const string = (): string => {
    if (text[index] !== '"') return invalid();
    const start = index++;
    while (index < text.length) {
      const character = text[index++];
      if (character === '\\') { index++; continue; }
      if (character === '"') {
        try { return JSON.parse(text.slice(start, index)) as string; } catch { return invalid(); }
      }
    }
    return invalid();
  };
  const value = (depth: number): void => {
    if (depth > consoleLimits.depth || ++nodes > consoleLimits.nodes) limited();
    whitespace();
    if (text[index] === '{') {
      index++; whitespace(); const names = new Set<string>();
      if (text[index] === '}') { index++; return; }
      while (true) {
        whitespace(); const name = string();
        if (names.has(name)) invalid(); names.add(name);
        if (names.size > consoleLimits.properties) limited();
        whitespace(); if (text[index++] !== ':') invalid();
        value(depth + 1); whitespace();
        const next = text[index++]; if (next === '}') return; if (next !== ',') invalid();
      }
    }
    if (text[index] === '[') {
      index++; whitespace(); let count = 0;
      if (text[index] === ']') { index++; return; }
      while (true) {
        if (++count > consoleLimits.arrayLength) limited(); value(depth + 1); whitespace();
        const next = text[index++]; if (next === ']') return; if (next !== ',') invalid();
      }
    }
    if (text[index] === '"') { string(); return; }
    for (const literal of ['true', 'false', 'null']) if (text.startsWith(literal, index)) { index += literal.length; return; }
    number.lastIndex = index; const match = number.exec(text);
    if (!match) invalid(); else index = number.lastIndex;
  };
  value(0); whitespace(); if (index !== text.length) invalid();
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { return invalid(); }
  try { inspectJson(parsed, { maxBytes: consoleLimits.requestBytes, maxDepth: consoleLimits.depth, maxNodes: consoleLimits.nodes,
    maxArrayLength: consoleLimits.arrayLength, maxProperties: consoleLimits.properties }); }
  catch { throw new ConsoleJSONError('SERIALIZATION_INVALID', 'The request must contain bounded finite ordinary JSON data.'); }
  return parsed;
}

export function consoleResponseText(response: AutomationResponse): string {
  inspectJson(response, { maxBytes: consoleLimits.responseBytes, maxDepth: consoleLimits.depth + 2,
    maxNodes: consoleLimits.nodes + 32, maxArrayLength: consoleLimits.arrayLength, maxProperties: consoleLimits.properties });
  const compact = JSON.stringify(response);
  if (compact.length <= 200000) {
    const formatted = JSON.stringify(response, null, 2);
    if (new TextEncoder().encode(formatted).length <= consoleLimits.responseTextBytes) return formatted;
  }
  return compact;
}
