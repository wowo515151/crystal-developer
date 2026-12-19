// Bounded draft-07 subset used by the checked-in v1 contracts. Schema admission
// is performed by the native generator before these validators are emitted.
const forbidden = new Set(['__proto__', 'prototype', 'constructor']);
const own = (value, key) => Object.hasOwn(value, key);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const pointer = key => String(key).replaceAll('~', '~0').replaceAll('/', '~1');
class NativeResourceLimit extends Error {}
const limit = () => { throw new NativeResourceLimit('Native contract resource limit'); };

function wire(value) {
  const active = new WeakSet(), stack = [{ value, depth: 0 }];
  let nodes = 0, scheduled = 1, bytes = 0;
  const add = n => { bytes += n; if (bytes > 8388608) limit(); };
  const string = text => {
    if (text.length > 8388608) limit();
    add(2);
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      if (c >= 0xd800 && c <= 0xdbff) {
        const d = text.charCodeAt(++i); if (!(d >= 0xdc00 && d <= 0xdfff)) throw Error('unicode');
        add(4);
      } else if (c >= 0xdc00 && c <= 0xdfff) throw Error('unicode');
      else if (c === 34 || c === 92 || [8, 9, 10, 12, 13].includes(c)) add(2);
      else if (c < 32) add(6);
      else add(c < 128 ? 1 : c < 2048 ? 2 : 3);
    }
  };
  while (stack.length) {
    const frame = stack.pop(), v = frame.value;
    if (frame.exit) { active.delete(v); continue; }
    if (++nodes > 200000 || frame.depth > 64) limit();
    if (v === null || typeof v === 'boolean') { add(v === false ? 5 : 4); continue; }
    if (typeof v === 'number') { if (!Number.isFinite(v)) throw Error('number'); add(String(v).length); continue; }
    if (typeof v === 'string') { string(v); continue; }
    if (typeof v !== 'object' || active.has(v)) throw Error('data');
    const array = Array.isArray(v), proto = Object.getPrototypeOf(v), keys = Reflect.ownKeys(v);
    if (array ? proto !== Array.prototype : proto !== Object.prototype && proto !== null) throw Error('prototype');
    if (array ? v.length > 10000 : keys.length > 1024) limit();
    if (array && keys.length !== v.length + 1) throw Error('size');
    const fields = array ? Array.from({ length: v.length }, (_, i) => String(i)) : keys;
    scheduled += fields.length; if (scheduled > 200000) limit();
    active.add(v); stack.push({ value: v, exit: true }); add(2 + Math.max(0, fields.length - 1));
    for (const key of fields) {
      if (typeof key !== 'string' || forbidden.has(key)) throw Error('key');
      const d = Object.getOwnPropertyDescriptor(v, key);
      if (!d || !('value' in d) || !d.enumerable) throw Error('descriptor');
      if (!array) { string(key); add(1); }
      stack.push({ value: d.value, depth: frame.depth + 1 });
    }
  }
}
function equal(a, b, charge = () => {}) {
  charge();
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => equal(v, b[i], charge));
  if (object(a) && object(b)) {
    const keys = Object.keys(a); return keys.length === Object.keys(b).length && keys.every(k => own(b, k) && equal(a[k], b[k], charge));
  }
  return false;
}
function matchesType(v, type) {
  switch (type) {
    case 'null': return v === null;
    case 'object': return object(v);
    case 'array': return Array.isArray(v);
    case 'integer': return typeof v === 'number' && Number.isInteger(v);
    default: return typeof v === type;
  }
}
export function createNativeValidators(schemas) {
  const byId = new Map(schemas.map(s => [s.$id, s])), patterns = new Map();
  function validateRoot(schema, value) {
    let work = 0;
    const fail = (path, location, keyword, params = {}) => ({ instancePath: path, schemaPath: location + '/' + keyword,
      keyword, params, message: 'must satisfy ' + keyword });
    function visit(s, v, path, location, depth) {
      if (++work > 2000000 || depth > 256) limit();
      if (s === true) return null;
      if (s === false) return fail(path, location, 'false schema');
      if (s.$ref) return visit(byId.get(s.$ref), v, path, s.$ref, depth + 1);
      if (s.type && !(Array.isArray(s.type) ? s.type : [s.type]).some(t => matchesType(v, t))) return fail(path, location, 'type', { type: s.type });
      if (own(s, 'const') && !equal(v, s.const)) return fail(path, location, 'const', { allowedValue: s.const });
      if (s.enum && !s.enum.some(x => equal(v, x))) return fail(path, location, 'enum', { allowedValues: s.enum });
      if (s.not !== undefined && !visit(s.not, v, path, location + '/not', depth + 1)) return fail(path, location, 'not');
      if (s.anyOf && !s.anyOf.some((child, i) => !visit(child, v, path, location + '/anyOf/' + i, depth + 1))) return fail(path, location, 'anyOf');
      if (s.oneOf && s.oneOf.filter((child, i) => !visit(child, v, path, location + '/oneOf/' + i, depth + 1)).length !== 1) return fail(path, location, 'oneOf');
      if (typeof v === 'number') {
        for (const [key, bad] of [['minimum', v < s.minimum], ['maximum', v > s.maximum],
          ['exclusiveMinimum', v <= s.exclusiveMinimum], ['exclusiveMaximum', v >= s.exclusiveMaximum]])
          if (own(s, key) && bad) return fail(path, location, key, { limit: s[key] });
      }
      if (typeof v === 'string') {
        const length = [...v].length;
        if (own(s, 'minLength') && length < s.minLength) return fail(path, location, 'minLength', { limit: s.minLength });
        if (own(s, 'maxLength') && length > s.maxLength) return fail(path, location, 'maxLength', { limit: s.maxLength });
        if (s.pattern) {
          if (!patterns.has(s.pattern)) patterns.set(s.pattern, new RegExp(s.pattern, 'u'));
          if (!patterns.get(s.pattern).test(v)) return fail(path, location, 'pattern', { pattern: s.pattern });
        }
      }
      if (Array.isArray(v)) {
        if (own(s, 'minItems') && v.length < s.minItems) return fail(path, location, 'minItems', { limit: s.minItems });
        if (own(s, 'maxItems') && v.length > s.maxItems) return fail(path, location, 'maxItems', { limit: s.maxItems });
        if (s.uniqueItems) for (let i = 0; i < v.length; i++) for (let j = 0; j < i; j++) {
          if (++work > 2000000) limit();
          if (equal(v[i], v[j], () => { if (++work > 2000000) limit(); })) return fail(path, location, 'uniqueItems', { i, j });
        }
        for (let i = 0; i < v.length; i++) {
          const child = Array.isArray(s.items) ? (s.items[i] ?? s.additionalItems ?? true) : (s.items ?? true);
          const issue = visit(child, v[i], path + '/' + i, location + '/items', depth + 1); if (issue) return issue;
        }
      } else if (object(v)) {
        const keys = Object.keys(v);
        if (own(s, 'minProperties') && keys.length < s.minProperties) return fail(path, location, 'minProperties', { limit: s.minProperties });
        if (own(s, 'maxProperties') && keys.length > s.maxProperties) return fail(path, location, 'maxProperties', { limit: s.maxProperties });
        for (const key of s.required ?? []) if (!own(v, key)) return fail(path, location, 'required', { missingProperty: key });
        for (const key of keys) {
          if (s.propertyNames !== undefined) {
            const issue = visit(s.propertyNames, key, path, location + '/propertyNames', depth + 1); if (issue) return issue;
          }
          const defined = s.properties && own(s.properties, key);
          if (!defined && s.additionalProperties === false) return fail(path, location, 'additionalProperties', { additionalProperty: key });
          const child = defined ? s.properties[key] : (s.additionalProperties ?? true);
          const issue = visit(child, v[key], path + '/' + pointer(key), location + (defined ? '/properties/' + pointer(key) : '/additionalProperties'), depth + 1);
          if (issue) return issue;
        }
      }
      return null;
    }
    try { wire(value); return visit(schema, value, '', schema.$id + '#', 0); }
    catch (error) { return fail('', schema.$id + '#', error instanceof NativeResourceLimit ? 'resourceLimit' : 'wireOrWorkLimit'); }
  }
  return Object.fromEntries(schemas.map(schema => {
    const validate = value => { const issue = validateRoot(schema, value); validate.errors = issue ? [issue] : null; return !issue; };
    validate.errors = null; return ['validate' + schema.title, validate];
  }));
}
