import { inspectWannier90HrNative } from './wannier90-hr-review-native.mjs';

/** Agent-facing read-only intake; supplied bytes and claims remain untrusted. */
export async function inspectWannier90HrAgent(input, signal) {
  const evidence = await inspectWannier90HrNative(input, signal);
  return Object.freeze({ ...evidence, interface: 'agent', authority: 'read-only supplied-text inspection',
    rightsVerified: false, modelAdmission: false });
}
