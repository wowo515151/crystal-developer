import { inspectWannier90Hr } from '../../data/src/wannier90-hr-review.mjs';

export async function inspectWannier90HrNative(input, signal) {
  if (signal?.aborted) throw Object.assign(Error('Wannier90 intake cancelled.'), { code: 'CANCELLED' });
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).some(key => !['text', 'binding', 'wsvec'].includes(key)) ||
      typeof input.text !== 'string' || !input.binding) throw Object.assign(Error('Invalid Wannier90 review request.'), { code: 'VALIDATION_FAILED' });
  const result = await inspectWannier90Hr(input.text, input.binding,
    input.wsvec === undefined ? {} : { wsvec: input.wsvec });
  if (signal?.aborted) throw Object.assign(Error('Wannier90 intake cancelled.'), { code: 'CANCELLED' });
  return result;
}
