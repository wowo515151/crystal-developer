// Evidence is a projection, never an exception/result serialization. Arbitrary
// messages and stacks may contain guest source, emitted code or portable bodies.
const states = new Set(['queued', 'validating', 'compiling', 'initializing', 'running', 'finalizing', 'succeeded', 'failed', 'cancelled', 'timed_out']);
const messages = new Set(['Native method did not succeed.', 'Reference run did not succeed.']);
const code = value => typeof value === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(value) ? value : 'UNCLASSIFIED';
const state = value => states.has(value) ? value : 'unknown';
const evidence = new WeakMap();

export function statusFailure(message, result, method) {
  const fixedMessage = messages.has(message) ? message : 'Native check did not succeed.';
  const error = new Error(fixedMessage);
  evidence.set(error, {
    state: state(result?.state),
    phase: state(result?.error?.phase ?? result?.failure?.phase),
    code: code(result?.error?.code ?? result?.failure?.code ?? result?.runtime?.error?.code),
    message: fixedMessage,
    ...(typeof method === 'string' && /^[a-zA-Z][a-zA-Z0-9.]{0,79}$/.test(method) ? { method } : {}),
    ...(typeof result?.ok === 'boolean' ? { ok: result.ok } : {}),
    artifactCount: Array.isArray(result?.artifacts) ? result.artifacts.length : 0,
    diagnosticCount: Array.isArray(result?.diagnostics) ? result.diagnostics.length : 0,
  });
  return error;
}

export function failureEvidence(error) {
  return evidence.get(error) ?? {
    code: code(error?.code),
    message: 'Hosted check failed; arbitrary exception text and stack were withheld.',
  };
}

export function observationEvidence(row) {
  if (!/^[a-zA-Z0-9_.:-]{1,160}$/.test(row.name) || row.state !== 'passed') {
    throw new Error('Invalid evidence observation metadata');
  }
  const details = {};
  for (const key of ['sourceHash', 'emittedHash', 'consultedCatalogueHash']) {
    if (row.details?.[key] !== undefined) {
      if (!/^[a-f0-9]{64}$/.test(row.details[key])) throw new Error('Invalid evidence hash');
      details[key] = row.details[key];
    }
  }
  for (const key of ['frontierCount', 'bridgeCalls', 'artifactCount', 'supportedMethodCount', 'concreteRows']) {
    if (row.details?.[key] !== undefined) {
      if (!Number.isSafeInteger(row.details[key]) || row.details[key] < 0) throw new Error('Invalid evidence count');
      details[key] = row.details[key];
    }
  }
  for (const key of ['nativeCosts', 'ZT']) {
    if (row.details?.[key] !== undefined) {
      const values = row.details[key];
      if (!Array.isArray(values) || values.length > 16 || values.some(value =>
        typeof value === 'number' ? !Number.isFinite(value) : typeof value !== 'string' || !/^-?\d{1,80}(?:\.\d{1,80})?$/.test(value))) {
        throw new Error('Invalid evidence numeric values');
      }
      details[key] = [...values];
    }
  }
  return { name: row.name, state: 'passed', ...(Object.keys(details).length ? { details } : {}) };
}
