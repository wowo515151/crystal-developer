// Separate, explicitly dispatched hosted exploratory cohort.
process.argv.push('--cohort');
await import('./run-pubchem-mmff94-genuine.mjs');
