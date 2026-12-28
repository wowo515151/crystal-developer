import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { molecularQueryCoverage } from './report-molecular-query-coverage.mjs';

const digest = value => createHash('sha256').update(value).digest('hex');
const source = await molecularQueryCoverage();
const registryBytes = readFileSync(new URL('../packages/chains/src/molecular-compatibility.mjs', import.meta.url));
const methods = source.compatibility.methods;
const allowedFailures = new Set(['QUERY_HELD_OUT', 'NO_CANDIDATE', 'NO_RETAINED_FOLLOWUP',
  'SOURCE_RIGHTS_UNASSESSED', 'REQUIRED_DIMENSION_UNAVAILABLE', 'RETAINED_SDF_BODY_ABSENT',
  'RETAINED_ISOMERIC_SMILES_ABSENT', 'SOURCE_RECORD_UNAVAILABLE']);

const groups = source.groups.map(group => ({
  id: group.id,
  rows: group.rows.map(row => {
    const methodFailures = row.methodFailures === null ? null : methods.map(methodId => ({
      methodId,
      firstFailure: row.methodFailures[methodId]
    }));
    const result = {
      position: row.position,
      challengeTag: row.challengeTag,
      searched: row.searched,
      candidate: row.candidate,
      followedUp: row.followedUp,
      dimension: row.dimension,
      identityMatched: row.cidMatched,
      rightsPermitted: row.permitted,
      methodEligible: row.methodEligible,
      attempted: row.attempted,
      completed: row.completed,
      firstFailure: row.firstFailure,
      methodFailures
    };
    if (!allowedFailures.has(result.firstFailure)) throw new Error('Unexpected source disposition.');
    if (methodFailures?.some(pair => pair.firstFailure !== null && !allowedFailures.has(pair.firstFailure)))
      throw new Error('Unexpected method disposition.');
    return result;
  })
}));

const catalogue = {
  schema: 'crystaldeveloper.pubchem-usability-catalogue@1',
  sourcePins: {
    inventorySHA256: source.inventoryDigest,
    discoveryReceiptSHA256: source.queryDigest,
    retainedReceiptSHA256: source.structureDigest,
    trustRegistrySHA256: digest(registryBytes)
  },
  methods,
  groups,
  accounting: {
    challengeRows: 16,
    searchedRows: groups[0].rows.filter(row => row.searched).length,
    candidateRows: groups[0].rows.filter(row => row.candidate).length,
    followedUpRows: groups[0].rows.filter(row => row.followedUp).length,
    distinctCandidates: source.distinctCandidates,
    distinctFollowups: source.distinctFollowups,
    rightsPermittedPairs: source.compatibility.distinctPairs === 16
      ? source.groups[0].rows.reduce((sum, row) => sum + Object.values(row.methodFailures ?? {}).filter(value => value === null).length, 0)
      : 0,
    inspectedRecordMethodPairs: source.compatibility.distinctPairs,
    holdoutRows: groups[1].rows.length,
    holdoutSearchedRows: groups[1].rows.filter(row => row.searched).length
  },
  controls: { scientificAdmission: false, execution: 'not-run', providerAction: 'none', publicIdentifiers: false }
};

const output = JSON.stringify(catalogue, null, 2) + '\n';
if (process.argv.length === 3 && process.argv[2] === '--write')
  writeFileSync(new URL('../packages/data/src/pubchem-usability-catalogue.json', import.meta.url), output);
else process.stdout.write(output);
