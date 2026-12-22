import type { ChainNodeState } from './chain-executor.ts';

/** Validate an inert unsuccessful node against its retained dependency. */
export function validateUnsuccessfulChainNode(value: unknown, parent?: ChainNodeState):
  asserts value is ChainNodeState & { status: 'failed' | 'cancelled' | 'timed-out' | 'skipped'; code: string } {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw Object.assign(new Error('Invalid unsuccessful chain outcome.'), { code: 'VALIDATION_FAILED' });
  const node = value as Record<string, unknown>;
  const valid = Object.keys(node).length === 3 && typeof node.id === 'string' && Object.hasOwn(node, 'status') &&
    Object.hasOwn(node, 'code') && typeof node.code === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(node.code) &&
    (node.status === 'failed' && (!parent || parent.status === 'succeeded') && !['CANCELLED','TIMED_OUT','DEPENDENCY_FAILED'].includes(node.code) ||
     node.status === 'skipped' && node.code === 'DEPENDENCY_FAILED' && !!parent && parent.status !== 'succeeded' ||
     node.status === 'cancelled' && node.code === 'CANCELLED' || node.status === 'timed-out' && node.code === 'TIMED_OUT');
  if (!valid) throw Object.assign(new Error('Invalid unsuccessful chain outcome.'), { code: 'VALIDATION_FAILED' });
}
