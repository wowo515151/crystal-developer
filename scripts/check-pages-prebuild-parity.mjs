import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Read the named step subset used by these two workflows. Never execute YAML.
export function prebuildSteps(source, job, boundary) {
  const lines = source.replace(/\r\n/g, '\n').split('\n');
  const start = lines.findIndex(line => line === `  ${job}:`);
  if (start < 0) throw new Error(`Missing job ${job}`);
  const end = lines.findIndex((line, i) => i > start && /^  \S[^:]*:$/.test(line));
  const jobLines = lines.slice(start + 1, end < 0 ? undefined : end);
  const first = jobLines.indexOf('    steps:');
  if (first < 0) throw new Error(`Missing steps in ${job}`);
  const steps = [];
  for (let i = first + 1; i < jobLines.length; i++) {
    const named = /^      - name: (.+)$/.exec(jobLines[i]);
    if (/^      - (?!name:|uses:)/.test(jobLines[i]))
      throw new Error(`Unsupported unnamed step in ${job}`);
    if (!named) continue;
    const name = named[1];
    if (name === boundary) return steps;
    let j = i + 1;
    while (j < jobLines.length && !/^      - /.test(jobLines[j])) j++;
    const body = jobLines.slice(i + 1, j);
    const run = body.findIndex(line => /^        run: /.test(line));
    if (run < 0) throw new Error(`Missing run in ${name}`);
    const inline = body[run].slice('        run: '.length);
    const commands = inline === '|'
      ? body.slice(run + 1).filter(line => line.trim()).map(line => {
          if (!line.startsWith('          ')) throw new Error(`Unexpected run indentation in ${name}`);
          return line.slice(10);
        }).join('\n')
      : inline;
    if (!commands || (inline !== '|' && body.slice(run + 1).some(line => line.trim())))
      throw new Error(`Unsupported run in ${name}`);
    if (body.some(line => /^        (if|env|working-directory|shell):/.test(line)))
      throw new Error(`Review conditional or scoped prebuild step ${name}`);
    steps.push({ name, commands });
    i = j - 1;
  }
  throw new Error(`Missing boundary ${boundary}`);
}

export function comparePrebuild(normal, verify) {
  const aliases = new Map([
    ['Validate the reviewed lock and install without package hooks', 'Validate lock and install without lifecycle hooks'],
    ['Generate and check canonical contracts', 'Generate and check canonical contracts'],
  ]);
  const extra = 'Check public projection source contracts';
  const normalNames = new Set(normal.map(step => step.name));
  const verifyCore = verify.filter(step => step.name !== extra);
  const additional = verify.find(step => step.name === extra);
  if (additional) {
    const command = /^node --test ((?:[\w./-]+\.test\.mjs)(?: [\w./-]+\.test\.mjs)*)$/.exec(additional.commands);
    const normalPublic = normal.find(step => step.name === 'Check public profile wiring and identity');
    if (!command || !normalPublic || command[1].split(' ').some(file => !normalPublic.commands.split(' ').includes(file)))
      throw new Error('Verify-only projection step is outside the normal public test scope');
  }
  if (normalNames.size !== normal.length || new Set(verify.map(step => step.name)).size !== verify.length)
    throw new Error('Duplicate prebuild step');
  if (normal.length !== verifyCore.length) throw new Error('Prebuild step count differs');
  for (let i = 0; i < normal.length; i++) {
    const expected = normal[i], actual = verifyCore[i];
    if ((aliases.get(expected.name) ?? expected.name) !== actual.name || expected.commands !== actual.commands)
      throw new Error(`Prebuild mismatch at ${expected.name}`);
  }
  return { matched: normal.length, verifyOnly: verify.filter(step => step.name === extra).map(step => step.name) };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const workflow = name => readFileSync(new URL(`../.github/workflows/${name}`, import.meta.url), 'utf8');
  const normal = prebuildSteps(workflow('dataviewer-pages.yml'), 'build-and-test', 'Provision pinned Chromium on the hosted runner');
  const verify = prebuildSteps(workflow('dataviewer-public-full-verify.yml'), 'verify', 'Stage exact reviewed hosted runtimes');
  console.log(JSON.stringify(comparePrebuild(normal, verify)));
}
