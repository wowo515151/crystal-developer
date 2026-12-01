import { inspectJson } from '../../contracts/src/json.ts';
import { immutable } from './composition.ts';
import { invalid, limited, type Rational, type RationalArithmetic } from './rational.ts';
export interface MatrixAnalysis {
  readonly status: 'unique-positive-ray' | 'ambiguous' | 'only-zero' | 'sign-incompatible';
  readonly rank: number; readonly columns: number; readonly freeColumns: readonly number[];
  readonly nullspaceBasis: readonly (readonly string[])[]; readonly coefficients?: readonly string[];
}
/** Exact bounded row elimination; this is nominal algebra, never reaction feasibility.
 * Method verified against MIT18.06SC lecture7: row operations preserve the nullspace,
 * pivot rank determines free variables, whose special solutions span the nullspace.
 * https://ocw.mit.edu/courses/18-06sc-linear-algebra-fall-2011/dddb31dfe72d2e2e2fd09e74713b7775_MIT18_06SCF11_Ses1.7sum.pdf
 * Chemical caller signs reactant columns negative and product columns positive.
 * IUPAC stoichiometric-number definition: https://goldbook.iupac.org/terms/view/S06025
 */
export function analyzeConservationMatrix(input: unknown, arithmetic: RationalArithmetic): MatrixAnalysis {
  inspectJson(input, { maxBytes: 1_048_576, maxDepth: 4, maxNodes: 10_000, maxArrayLength: 128 });
  if (!Array.isArray(input) || !input.length) invalid('Conservation matrix requires rows');
  if (input.length > 119) limited('Conservation matrix row bound exceeded');
  if (!Array.isArray(input[0]) || !input[0].length) invalid('Conservation matrix requires columns');
  const columns = input[0].length;
  if (columns > 64) limited('Conservation matrix species bound exceeded');
  const rows: Rational[][] = input.map(row => {
    if (!Array.isArray(row) || row.length !== columns) invalid('Conservation matrix must be rectangular');
    return row.map(value => { if (typeof value !== 'string') invalid('Matrix entries must be exact rational strings'); return arithmetic.signed(value); });
  });
  const zero = arithmetic.signed('0'), one = arithmetic.signed('1'), pivots: number[] = [];
  let rank = 0;
  for (let column = 0; column < columns && rank < rows.length; column++) {
    const pivotRow = rows.findIndex((row, index) => index >= rank && !arithmetic.isZero(row[column]));
    if (pivotRow < 0) continue;
    [rows[rank], rows[pivotRow]] = [rows[pivotRow], rows[rank]];
    const pivot = rows[rank][column];
    for (let j = column; j < columns; j++) rows[rank][j] = arithmetic.div(rows[rank][j], pivot);
    for (let i = 0; i < rows.length; i++) {
      if (i === rank || arithmetic.isZero(rows[i][column])) continue;
      const factor = rows[i][column];
      for (let j = column; j < columns; j++) rows[i][j] = arithmetic.sub(rows[i][j], arithmetic.mul(factor, rows[rank][j]));
    }
    pivots.push(column); rank++;
  }
  const freeColumns = Array.from({ length: columns }, (_, i) => i).filter(i => !pivots.includes(i));
  const basis = freeColumns.map(free => {
    const vector = Array.from({ length: columns }, () => zero); vector[free] = one;
    for (let row = 0; row < pivots.length; row++) vector[pivots[row]] = arithmetic.sub(zero, rows[row][free]);
    // Verify the candidate against the original matrix, independently of mutated RREF rows.
    for (const original of input) {
      let residual = zero;
      for (let j = 0; j < columns; j++) residual = arithmetic.add(residual, arithmetic.mul(arithmetic.signed(original[j]), vector[j]));
      if (!arithmetic.isZero(residual)) invalid('Internal exact nullspace verification failed');
    }
    return vector;
  });
  const base = { rank, columns, freeColumns, nullspaceBasis: basis.map(vector => vector.map(value => arithmetic.text(value))) };
  if (!basis.length) return immutable({ ...base, status: 'only-zero' });
  if (basis.length > 1) return immutable({ ...base, status: 'ambiguous' });
  const vector = basis[0];
  if (vector.some(value => arithmetic.isZero(value))) return immutable({ ...base, status: 'sign-incompatible' });
  const normalized = vector.map(value => arithmetic.div(value, vector[0]));
  if (normalized.some(value => arithmetic.text(value).startsWith('-'))) return immutable({ ...base, status: 'sign-incompatible' });
  for (const original of input) {
    let residual = zero;
    for (let j = 0; j < columns; j++) residual = arithmetic.add(residual, arithmetic.mul(arithmetic.signed(original[j]), normalized[j]));
    if (!arithmetic.isZero(residual)) invalid('Internal normalized solution verification failed');
  }
  return immutable({ ...base, status: 'unique-positive-ray', coefficients: normalized.map(value => arithmetic.positiveText(value)) });
}
