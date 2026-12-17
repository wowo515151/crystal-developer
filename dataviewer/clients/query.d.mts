export interface ParsedFormula {
  readonly counts: ReadonlyMap<string, number>;
  readonly reduced: readonly (readonly [string, number])[];
  readonly canonical: string;
  readonly molecularFormula: string;
}
export function parseFormula(input: unknown): ParsedFormula | null;
