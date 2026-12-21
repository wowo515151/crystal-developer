// Data-only analysis of fixed loader capabilities; never evaluate package members.
import { appendFileSync } from 'node:fs';
import { readHostedGmshPackage } from './inspect-gmsh-package.mjs';

try {
  const members = await readHostedGmshPackage();
  const core = members.get('package/dist/gmsh-core.mjs');
  const wrapper = members.get('package/dist/gmsh.mjs');
  if (!core || !wrapper || !process.env.GITHUB_OUTPUT || process.env.GITHUB_WORKFLOW_REF !==
    'wowo515151/crystal-developer/.github/workflows/gmsh-loader-screen.yml@refs/heads/main') throw Error();
  const s = core.toString('utf8'), w = wrapper.toString('utf8');
  const flags = [ /\bnew\s+Function\s*\(/.test(s), /\bFunction\s*\(/.test(s), /\beval\s*\(/.test(s),
    /\bnew\s+Worker\s*\(/.test(s), s.includes('SharedArrayBuffer'), s.includes('gmsh-core.wasm'),
    w.includes('gmsh-core.mjs'), w.includes('runtime.mjs'), w.includes('gmsh-descriptor.mjs') ];
  appendFileSync(process.env.GITHUB_OUTPUT, 'flags=' + flags.map(Number).join('') + '\n');
} catch { process.exitCode = 1; }
