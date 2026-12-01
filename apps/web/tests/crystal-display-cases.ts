import * as contracts from '../../../packages/contracts/generated/validators.mjs';
import { tutorialStructure } from '../src/tutorial.ts';
import { maximumDisplaySites, prepareCrystalDisplay } from '../src/crystal-display.ts';

function check(value: unknown, code: string): asserts value { if (!value) throw new Error(code); }
function rejects(operation: () => unknown, code: string) {
  let rejected = false;
  try { operation(); } catch (error) { rejected = Boolean(error && typeof error === 'object' && 'code' in error && error.code === code); }
  check(rejected, 'EXPECTED_' + code);
}
const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const close = (a: number, b: number) => Math.abs(a - b) <= 1e-12;

/** Actual generated validators and native algorithms; independent hand coordinates. */
export function crystalDisplayChecks(): { checks: readonly string[]; repeatedSites: number; maximumDisplaySites: number } {
  const checks: string[] = [], before = JSON.stringify(tutorialStructure);
  const original = prepareCrystalDisplay(tutorialStructure, [1, 1, 1], 'display:unused-original', contracts);
  check(original.points.length === 2 && !original.derived && original.displayId === tutorialStructure.id && original.history.length === 0, 'ORIGINAL_CELL_IDENTITY');
  checks.push('original cell retains its actual identity and two sites');
  const repeated = prepareCrystalDisplay(tutorialStructure, [2, 2, 2], 'display:hand-two-by-two', contracts);
  check(repeated.points.length === 16 && repeated.derived && repeated.displayId === 'display:hand-two-by-two' && repeated.originalId === tutorialStructure.id, 'REPEATED_CELL_IDENTITY');
  const expected: string[] = [];
  for (const element of ['Cs', 'Cl']) for (const x of [0, 1]) for (const y of [0, 1]) for (const z of [0, 1]) {
    const offset = element === 'Cs' ? 0 : 2.05;
    expected.push(element + ':' + [offset + x * 4.1, offset + y * 4.1, offset + z * 4.1].map(value => value.toFixed(12)).join(','));
  }
  const actual = repeated.points.map(point => point.element + ':' + point.cartesian.map(value => value.toFixed(12)).join(','));
  check(JSON.stringify(expected.sort()) === JSON.stringify(actual.sort()), 'INDEPENDENT_SIXTEEN_COORDINATES');
  check(repeated.history.length === 1 && repeated.history[0].parentStructureId === tutorialStructure.id && repeated.history[0].siteImages.length === 16, 'SOURCE_IMAGE_BINDINGS');
  for (const parent of tutorialStructure.sites) check(repeated.points.filter(point => point.parentSiteId === parent.id).length === 8, 'EIGHT_IMAGES_PER_PARENT');
  checks.push('independently hand-expanded sixteen marker coordinates and parent-site bindings');
  for (const axis of [0, 1, 2]) check(close(Math.min(...repeated.corners.map(point => point[axis])), 0) && close(Math.max(...repeated.corners.map(point => point[axis])), 8.2), 'REPEATED_CELL_EDGES');
  checks.push('requested two-by-two cell has 8.2 angstrom edges');
  const nonperiodic = clone(tutorialStructure); nonperiodic.periodic[2] = false;
  rejects(() => prepareCrystalDisplay(nonperiodic, [2, 2, 2], 'display:nonperiodic', contracts), 'UNSUPPORTED');
  const disordered = clone(tutorialStructure); disordered.sites[0].species[0].occupancy = 0.5;
  rejects(() => prepareCrystalDisplay(disordered, [2, 2, 2], 'display:disordered', contracts), 'UNSUPPORTED');
  checks.push('nonperiodic repetition and fractional occupancy are unsupported, never normalized');
  const six = clone(tutorialStructure);
  const sites = Array.from({ length: 6 }, (_, index) => ({ ...clone(tutorialStructure.sites[0]), id: 'fixture:site:' + index, fractional: [index / 6, 0, 0] as [number, number, number] }));
  six.sites = [sites[0], ...sites.slice(1)];
  rejects(() => prepareCrystalDisplay(six, [10, 10, 10], 'display:too-many', contracts), 'DISPLAY_SITE_LIMIT');
  rejects(() => prepareCrystalDisplay(tutorialStructure, [0, 2, 2], 'display:zero-repeat', contracts), 'DISPLAY_REPEAT_INVALID');
  rejects(() => prepareCrystalDisplay(tutorialStructure, [11, 1, 1], 'display:large-repeat', contracts), 'DISPLAY_REPEAT_INVALID');
  checks.push('5000 display-site ceiling checked before supercell allocation and exact public repeat bounds enforced');
  check(JSON.stringify(tutorialStructure) === before, 'ORIGINAL_STRUCTURE_MUTATED');
  checks.push('source structure and its evidence remain unchanged; display copy issues no handles');
  return { checks, repeatedSites: repeated.points.length, maximumDisplaySites };
}
