/** JSON wire inspection, not caller authorization or a sandbox for host objects. */
export interface JsonLimits {
  maxBytes?: number;
  maxDepth?: number;
  maxNodes?: number;
  maxArrayLength?: number;
  maxProperties?: number;
}
export interface JsonStats { bytes: number; nodes: number; depth: number }
export class JsonWireError extends Error {
  readonly code: 'SERIALIZATION_INVALID' | 'RESOURCE_LIMIT';
  constructor(code: 'SERIALIZATION_INVALID' | 'RESOURCE_LIMIT', message: string) {
    super(message);
    this.name = 'JsonWireError';
    this.code = code;
  }
}

const defaults = { maxBytes: 2 * 1024 * 1024, maxDepth: 64, maxNodes: 25_000,
  maxArrayLength: 10_000, maxProperties: 1024 };
const forbidden = new Set(['__proto__', 'prototype', 'constructor']);
function invalid(message: string): never { throw new JsonWireError('SERIALIZATION_INVALID', message); }
function limited(message: string): never { throw new JsonWireError('RESOURCE_LIMIT', message); }
type Frame = { kind: 'value'; value: unknown; depth: number } | { kind: 'exit'; value: object };

/** Root depth is zero. Repeated aliases count each serialized occurrence. */
export function inspectJson(value: unknown, limits?: JsonLimits): JsonStats {
  const bound = { ...defaults };
  if (limits !== undefined) {
    if (!limits || typeof limits !== 'object') invalid('Limits must be an ordinary data object');
    for (const key of Reflect.ownKeys(limits)) {
      if (typeof key !== 'string' || !Object.hasOwn(defaults, key)) invalid('Unknown JSON limit');
      const descriptor = Object.getOwnPropertyDescriptor(limits, key);
      if (!descriptor || !('value' in descriptor) || !descriptor.enumerable) invalid('Limits must be enumerable data');
      const number: unknown = descriptor.value;
      if (typeof number !== 'number' || !Number.isSafeInteger(number) || number < 0) invalid('Limits must be nonnegative safe integers');
      bound[key as keyof typeof defaults] = number;
    }
  }
  let bytes = 0, nodes = 0, depth = 0, scheduled = 1;
  if (scheduled > bound.maxNodes) limited('JSON node budget exceeded');
  const add = (size: number) => {
    if (size > bound.maxBytes - bytes) limited('JSON byte budget exceeded');
    bytes += size;
  };
  // Count the standard compact JSON encoding without allocating an encoded copy
  // of a potentially oversized string. Lone UTF-16 surrogates are forbidden.
  const stringBytes = (text: string) => {
    add(2);
    for (let index = 0; index < text.length; index++) {
      const code = text.charCodeAt(index);
      if (code >= 0xd800 && code <= 0xdbff) {
        const next = text.charCodeAt(++index);
        if (!(next >= 0xdc00 && next <= 0xdfff)) invalid('Unpaired Unicode surrogate');
        add(4);
      } else if (code >= 0xdc00 && code <= 0xdfff) invalid('Unpaired Unicode surrogate');
      else if (code === 0x22 || code === 0x5c) add(2);
      else if (code < 0x20) add([8, 9, 10, 12, 13].includes(code) ? 2 : 6);
      else add(code < 0x80 ? 1 : code < 0x800 ? 2 : 3);
    }
  };
  const stack: Frame[] = [{ kind: 'value', value, depth: 0 }];
  const active = new WeakSet<object>();
  const schedule = (count: number, parentDepth: number) => {
    if (count > bound.maxNodes - scheduled) limited('JSON node budget exceeded');
    if (count && parentDepth >= bound.maxDepth) limited('JSON depth budget exceeded');
    scheduled += count;
  };
  while (stack.length) {
    const frame = stack.pop()!;
    if (frame.kind === 'exit') { active.delete(frame.value); continue; }
    nodes++;
    depth = Math.max(depth, frame.depth);
    if (frame.depth > bound.maxDepth) limited('JSON depth budget exceeded');
    const item = frame.value;
    if (item === null) { add(4); continue; }
    if (typeof item === 'boolean') { add(item ? 4 : 5); continue; }
    if (typeof item === 'number') {
      if (!Number.isFinite(item)) invalid('Non-finite JSON number');
      add(String(item).length); continue;
    }
    if (typeof item === 'string') { stringBytes(item); continue; }
    if (typeof item !== 'object') invalid('Value is not JSON data');
    if (active.has(item)) invalid('Cyclic JSON data');
    const children: unknown[] = [];
    if (Array.isArray(item)) {
      if (Object.getPrototypeOf(item) !== Array.prototype) invalid('Non-ordinary array');
      const length = Object.getOwnPropertyDescriptor(item, 'length')?.value as number;
      if (length > bound.maxArrayLength) limited('JSON array budget exceeded');
      schedule(length, frame.depth);
      const keys = Reflect.ownKeys(item);
      if (keys.length !== length + 1 || keys.some(key => typeof key !== 'string'))
        invalid('Sparse arrays and extra array properties are forbidden');
      for (let index = 0; index < length; index++) {
        const descriptor = Object.getOwnPropertyDescriptor(item, String(index));
        if (!descriptor || !('value' in descriptor)) invalid('Sparse arrays and accessors are forbidden');
        children.push(descriptor.value);
      }
      add(2 + Math.max(0, length - 1));
    } else {
      const prototype = Object.getPrototypeOf(item);
      if (prototype !== null && prototype !== Object.prototype) invalid('Non-plain JSON object');
      const keys = Reflect.ownKeys(item);
      if (keys.length > bound.maxProperties) limited('JSON property budget exceeded');
      schedule(keys.length, frame.depth);
      add(2 + Math.max(0, keys.length - 1));
      for (const key of keys) {
        if (typeof key !== 'string' || forbidden.has(key)) invalid('Forbidden JSON property');
        const descriptor = Object.getOwnPropertyDescriptor(item, key);
        if (!descriptor || !('value' in descriptor) || !descriptor.enumerable) invalid('JSON properties must be enumerable data');
        stringBytes(key); add(1);
        children.push(descriptor.value);
      }
    }
    active.add(item);
    stack.push({ kind: 'exit', value: item });
    for (let index = children.length - 1; index >= 0; index--)
      stack.push({ kind: 'value', value: children[index], depth: frame.depth + 1 });
  }
  return { bytes, nodes, depth };
}
