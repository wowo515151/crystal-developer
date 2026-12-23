// GitHub-hosted, one dispatch, fixed public CID cohort. No local solver execution.
process.argv.push('--breadth');
await import('./run-pubchem-mmff94-genuine.mjs');
