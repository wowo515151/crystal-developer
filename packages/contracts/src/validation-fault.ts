/** Native validators distinguish a bounded abstention from an invalid value.
 * Hosted validators have no such keyword and retain their existing behavior. */
export function isContractResourceLimit(validator: unknown): boolean {
  if (typeof validator !== 'function') return false;
  const errors = (validator as { errors?: readonly { keyword?: unknown }[] | null }).errors;
  return errors?.[0]?.keyword === 'resourceLimit';
}
