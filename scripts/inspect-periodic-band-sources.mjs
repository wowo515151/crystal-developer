#!/usr/bin/env node
import { inspectPeriodicBandSources } from '../packages/sdk/src/periodic-band-source-selection-native.mjs';

const [mode, targetId = 'all'] = process.argv.slice(2);
if (!['source-first', 'record-first'].includes(mode) || (targetId !== 'all' && !['JVASP-1002', 'JVASP-48', 'JVASP-5', 'mp-149'].includes(targetId))) {
  process.stderr.write('usage: node scripts/inspect-periodic-band-sources.mjs <source-first|record-first> [all|JVASP-1002|JVASP-48|JVASP-5|mp-149]\n');
  process.exitCode = 2;
} else {
  const result = await inspectPeriodicBandSources({ mode, targetId: targetId === 'all' ? null : targetId });
  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
}
