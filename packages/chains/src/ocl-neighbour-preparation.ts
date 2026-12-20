/** Public OCL neighbour preparation for the bounded explicit-H source contract.
 * The caller must verify indexed atom, bond and coordinate identity on both sides.
 * No field internals or inferred symmetry mappings are used.
 */
export const neighbourPreparationVersion = 'ocl-neighbours-source-index@1' as const;

type PublicMolecule = {
  getHandleHydrogenMap(): ArrayLike<number>;
  ensureHelperArrays(flags: number): void;
};
type PublicRuntime = { Molecule: { cHelperNeighbours: number } };

function insist(ok: unknown, reason: string): asserts ok {
  if (!ok) throw Object.assign(new Error(reason), { code: 'OPERATOR_FAILED' });
}

function bijection(map: number[], n: number) {
  return map.length === n && new Set(map).size === n &&
    map.every(i => Number.isInteger(i) && i >= 0 && i < n);
}

/** sourceToCurrent is established independently by the caller's source bridge.
 * getHandleHydrogenMap predicts current-index to post-helper-index. Verify the
 * prediction against public indexed source identity after preparation.
 */
export function prepareOCLSourceIndices(
  runtime: PublicRuntime, molecule: PublicMolecule, sourceToCurrent: number[],
  verifyIndexedSource: (sourceToMolecule: number[]) => void
) {
  const n = sourceToCurrent.length;
  insist(n > 0 && bijection(sourceToCurrent, n), 'source-to-current mapping');
  insist(runtime?.Molecule?.cHelperNeighbours === 1 &&
    typeof molecule?.getHandleHydrogenMap === 'function' &&
    typeof molecule?.ensureHelperArrays === 'function', 'public neighbour preparation unavailable');
  verifyIndexedSource(sourceToCurrent);
  const currentToPrepared = Array.from(molecule.getHandleHydrogenMap());
  insist(bijection(currentToPrepared, n), 'current-to-prepared mapping');
  const sourceToPrepared = sourceToCurrent.map(i => currentToPrepared[i]);
  insist(bijection(sourceToPrepared, n), 'source-to-prepared mapping');
  molecule.ensureHelperArrays(runtime.Molecule.cHelperNeighbours);
  verifyIndexedSource(sourceToPrepared);
  return { version: neighbourPreparationVersion, sourceToCurrent: [...sourceToCurrent],
    currentToPrepared, sourceToPrepared };
}

export function isPreparedSourceIndexReceipt(raw: any, n: number): boolean {
  if (!raw || raw.version !== neighbourPreparationVersion || Object.keys(raw).length !== 4) return false;
  const { sourceToCurrent: a, currentToPrepared: b, sourceToPrepared: c } = raw;
  return Array.isArray(a) && Array.isArray(b) && Array.isArray(c) &&
    bijection(a, n) && bijection(b, n) && bijection(c, n) &&
    a.every((i: number, source: number) => c[source] === b[i]);
}
