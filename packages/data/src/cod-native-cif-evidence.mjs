import { inspectCifText } from '../../../dataviewer/cif-inspection.mjs';
import { parseFormula, sameFormula } from '../../../dataviewer/clients/query.mjs';

const validCodId = value => typeof value === 'string' && /^\d{5,9}$/u.test(value);
const parseCifFormula = value => typeof value === 'string' ? parseFormula(value.replace(/\s+/gu, '')) : null;

function scalarToken(text, tag) {
  const escaped = tag.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  const line = text.split(/\r\n|\n|\r/u).find(value => new RegExp('^\\s*' + escaped + '\\s+', 'iu').test(value));
  if (!line) return null;
  const match = line.match(new RegExp('^\\s*' + escaped + '\\s+(.+?)\\s*(?:#.*)?$', 'iu'));
  if (!match) return null;
  const token = match[1].trim();
  if (token.length >= 2 && ((token[0] === "'" && token.at(-1) === "'")
    || (token[0] === '"' && token.at(-1) === '"'))) return token.slice(1, -1);
  return token;
}

/**
 * Retain a locally supplied CIF beside an explicitly selected COD record.
 * The file is never represented as OPTIMADE evidence or authenticated COD data.
 */
export async function inspectCodNativeCifEvidence({ id, formula, fileName, text, record }) {
  if (!validCodId(id) || typeof formula !== 'string' || !parseFormula(formula)) {
    throw new TypeError('Select a COD record with an exact formula before inspecting CIF evidence.');
  }
  if (typeof fileName !== 'string' || fileName.length > 255 || !/\.(?:cif|mmcif)$/iu.test(fileName)) {
    throw new TypeError('A CIF or mmCIF filename is required.');
  }
  const sourceRecord = record ?? { id, source: 'user-provided-cif', data: text, sourceUrl: null, license: 'unassessed' };
  if (!sourceRecord || (sourceRecord.id != null && sourceRecord.id !== id)
    || typeof sourceRecord.data !== 'string'
    || !['cod', 'user-provided-cif'].includes(sourceRecord.source)) {
    throw new TypeError('Native CIF record identity or source is invalid.');
  }
  const sourceText = sourceRecord.data;

  const inspected = await inspectCifText(sourceText, { fileName });
  const declaredCodId = scalarToken(sourceText, '_database_code_cod');
  const declaredFormula = scalarToken(sourceText, '_chemical_formula_sum');
  if (declaredCodId && declaredCodId !== id) throw new TypeError('CIF declared COD ID differs from the selected record.');
  const parsedDeclaredFormula = parseCifFormula(declaredFormula);
  if (parsedDeclaredFormula && !sameFormula(parsedDeclaredFormula, parseFormula(formula))) {
    throw new TypeError('CIF declared formula differs from the selected record.');
  }
  return {
    schema: 'cod-native-cif-evidence/v1',
    selectedRecord: { id, formula, source: 'selected-cod-record' },
    nativeSource: {
      kind: sourceRecord.source, fileName, rights: sourceRecord.license ?? 'unassessed',
      sourceUrl: typeof sourceRecord.sourceUrl === 'string' ? sourceRecord.sourceUrl : null,
      provenanceStatus: sourceRecord.source === 'cod' ? 'caller-supplied-cod-client-record-unverified' : 'user-provided-unverified',
      rightsStatus: 'unassessed',
      identityStatus: sourceRecord.source === 'cod' && sourceRecord.id === id ? 'caller-labelled-cod-id-matches-selection'
        : declaredCodId ? 'declared-id-matches-selection' : 'user-asserted-id-not-authenticated',
      formulaStatus: declaredFormula ? (parsedDeclaredFormula ? 'declared-formula-matches-selection' : 'declared-formula-not-normalized') : 'not-supplied',
      declaredCodId, declaredFormula,
      sourceSHA256: inspected.sourceSHA256, sourceBytes: inspected.sourceBytes,
      sourceText: inspected.sourceText, cellTokenLines: inspected.cellTokenLines,
      orderedSites: inspected.orderedSites,
    },
    structure: inspected.structure,
    limitations: [
      'User-supplied native CIF is separate from OPTIMADE and is not authenticated as the selected COD record.',
      'Rights remain unassessed; no publication or redistribution permission is inferred.',
      'Cell and site data remain source evidence; no XYZ conversion or physical identity is established.',
    ],
  };
}
