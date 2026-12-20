// Emit the isolated native command using the existing owned-workbench emitter.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { stripTypeScriptTypes } from 'node:module';
import { buildOwnedWorkbench, rewriteOwnedModule } from './build-owned-workbench.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const normalize = bytes => Buffer.from(bytes.toString('utf8').replace(/\r\n/g, '\n'));
const check = (value, code) => { if (!value) throw Error(code); };
const profile = JSON.parse(readFileSync('scripts/candidate-native-build-profile.json', 'utf8'));
const sources = ['apps/headless/commands/candidate-proposals.mjs','packages/sdk/src/candidate-proposal-agent.mjs','packages/sdk/src/candidate-proposals.ts'];
check(profile.version === 1 && sources.every(path => /^[a-f0-9]{64}$/.test(profile.pins[path]) &&
  sha(normalize(readFileSync(path))) === profile.pins[path]) && Object.keys(profile.pins).length === sources.length, 'SOURCE_PIN');
const output = process.argv[2];
check(process.argv.length === 3 && output, 'USAGE');
const built = buildOwnedWorkbench(output);
const manifest = JSON.parse(readFileSync('scripts/owned-workbench-manifest.json', 'utf8'));
const allowed = new Set([...manifest.modules.map(item => item.path), ...sources,
  'apps/web/owned-workbench/assets.mjs']);
const emitted = {};
for (const path of sources) {
  const source = normalize(readFileSync(path)).toString('utf8');
  const body = Buffer.from(rewriteOwnedModule(path.endsWith('.ts') ? stripTypeScriptTypes(source, { mode: 'strip' }) : source, path, allowed));
  const outputPath = path.endsWith('.ts') ? path.slice(0, -3) + '.js' : path;
  const destination = join(built.output, outputPath);
  mkdirSync(dirname(destination), { recursive: true });
  writeFileSync(destination, body, { flag: 'wx' }); emitted[outputPath] = sha(body);
}
const receipt = { version: 1, baseManifestSHA256: built.manifestSHA256,
  profileSHA256: sha(readFileSync('scripts/candidate-native-build-profile.json')), emitted };
writeFileSync(join(built.output, 'candidate-native-build.json'), JSON.stringify(receipt) + '\n', { flag: 'wx' });
process.stdout.write(JSON.stringify(receipt) + '\n');
