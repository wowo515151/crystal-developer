import type { ChainNodeState } from './chain-executor.ts';

/** Validate an inert unsuccessful node against its retained dependency. */
export function validateUnsuccessfulChainNode(node: ChainNodeState, parent?: ChainNodeState) {
  const valid = Object.keys(node).length === 3 && Object.hasOwn(node, 'id') && Object.hasOwn(node, 'status') &&
    Object.hasOwn(node, 'code') && typeof node.code === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(node.code) &&
    (node.status === 'failed' && (!parent || parent.status === 'succeeded') && !['CANCELLED','TIMED_OUT','DEPENDENCY_FAILED'].includes(node.code) ||
     node.status === 'skipped' && node.code === 'DEPENDENCY_FAILED' && !!parent && parent.status !== 'succeeded' ||
     node.status === 'cancelled' && node.code === 'CANCELLED' || node.status === 'timed-out' && node.code === 'TIMED_OUT');
  if (!valid) throw Object.assign(new Error('Invalid unsuccessful chain outcome.'), { code: 'VALIDATION_FAILED' });
}
