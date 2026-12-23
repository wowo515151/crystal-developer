import { getSolver } from '../../../dataviewer/solvers/registry.mjs';
import { inspectPubChemIdentityCapture } from './pubchem-identity.mjs';

/** Prepare an explicit MMFF94 request from retained provider evidence. Never runs a solver. */
export async function preparePubChemMMFF94Selection(raw, cid) {
  const inspected = await inspectPubChemIdentityCapture(raw);
  if (typeof cid !== 'string' || !inspected.capture.cids.includes(cid)) throw new TypeError('Select a captured CID.');
  const solver = getSolver('openchemlib-mmff94');
  const row = inspected.capture.records.find(record => record.cid === cid);
  const properties = row.properties;
  const identityHints = properties?.status === 'captured' && properties.cidCheck === 'matched' ? Object.freeze({
    charge: properties.properties?.Charge ?? null,
    componentSeparator: typeof properties.properties?.SMILES === 'string' ? properties.properties.SMILES.includes('.') : null,
    sdfDimension: row.sdf?.status === 'captured' && row.sdf.cidCheck === 'matched' ? row.sdf.dimension : null
  }) : null;
  const smiles = properties?.status === 'captured' && properties.cidCheck === 'matched'
    ? properties.properties?.SMILES : null;
  const reason = !solver ? 'SOLVER_UNAVAILABLE' : properties?.status === 'unavailable' ? 'PROVIDER_PROPERTIES_UNAVAILABLE'
    : !smiles ? 'MATCHED_ISOMERIC_SMILES_UNAVAILABLE'
    : smiles.length > 4000 || /[\r\n\0]/u.test(smiles) || !smiles.trim() ? 'SMILES_OUTSIDE_INPUT_PROFILE' : null;
  return Object.freeze({ solverId: 'openchemlib-mmff94', cid, status: reason ? 'ineligible' : 'input-ready',
    reason, input: reason ? null : Object.freeze({ smiles: smiles.trim(), maxIterations: 1000 }),
    executed: false, scientificAdmission: false,
    providerReason: properties?.status === 'unavailable' ? properties.reason : null, identityHints,
    provenance: Object.freeze({ propertiesSha256: properties?.status === 'captured' ? properties.sha256 : null,
      requestUrl: properties?.status === 'captured' ? properties.url : null }),
    limitations: 'Input shape only. Force-field parameterization and chemical validity require solver validation.' });
}
