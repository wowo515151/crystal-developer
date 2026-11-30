import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { selectNode24, actionRefURL, configurationOutcome, assertConfigurationArtifactNames } from './configuration-proposal.mjs';

test('tool metadata chooses newest stable Node24 numerically without adopting another major', () => {
  const item = (version, npm = '11.19.1') => ({ version, npm, date: '2026-11-30', lts: 'Krypton' });
  const chosen = selectNode24([item('v26.12.0'), item('v24.9.0'), item('v24.22.3'), item('v24.23.0-rc.1'), item('v24.10.0')], '24.22.3');
  assert.equal(chosen.availableVersion, '24.22.3');
  assert.equal(chosen.bundledNpm, '11.19.1');
  assert.equal(configurationOutcome(chosen, '11.19.1', [{ currentCommit: 'a', availableCommit: 'a' }]), 'no-op');
  assert.equal(configurationOutcome({ ...chosen, availableVersion: '24.24.0' }, '11.19.1', []), 'candidate-configuration-changes');
  assert.equal(configurationOutcome(chosen, '11.18.0', []), 'candidate-configuration-changes');
  assert.equal(configurationOutcome(chosen, '11.19.1', [{ currentCommit: 'a', availableCommit: 'b' }]), 'candidate-configuration-changes');
  assert.throws(() => selectNode24([item('v26.12.0')], '24.22.3'), /Node24 stable release/);
});

test('action metadata URL is confined to tracked official publishers and safe version tags', () => {
  assert.equal(actionRefURL('actions/checkout', 'v6'), 'https://api.github.com/repos/actions/checkout/git/ref/tags/v6');
  for (const repository of ['attacker/action', 'actions/../../escape', 'actions/checkout?token=secret']) assert.throws(() => actionRefURL(repository, 'v6'));
  for (const tag of ['latest', 'v6/../../main', 'v6?secret=x', 'refs/heads/main']) assert.throws(() => actionRefURL('actions/checkout', tag));
});

test('configuration artifact cannot carry installer files or workflow changes', () => {
  assertConfigurationArtifactNames(['configuration-proposal.json']);
  for (const names of [[], ['configuration-proposal.json', 'package-lock.json'], ['configuration-proposal.json', '.github/workflows/release.yml'], ['../configuration-proposal.json']]) {
    assert.throws(() => assertConfigurationArtifactNames(names), /only its trusted metadata JSON/);
  }
});

test('configuration job is independent and read-only and publishes only its separate metadata artifact', () => {
  const workflow = readFileSync(new URL('../.github/workflows/dependency-proposal.yml', import.meta.url), 'utf8');
  const configuration = workflow.slice(workflow.indexOf('  configuration-metadata:'));
  assert.match(configuration, /github\.event_name == 'workflow_dispatch'/);
  assert.match(configuration, /github\.ref == format\('refs\/heads\/\{0\}', github\.event\.repository\.default_branch\)/);
  assert.match(configuration, /vars\.HOSTED_EXECUTION_AUTHORIZED == 'true'/);
  assert.match(configuration, /contents: read/);
  assert.match(configuration, /persist-credentials: false/);
  assert.match(configuration, /package-manager-cache: false/);
  assert.match(configuration, /name: trusted-configuration-proposal/);
  assert.match(configuration, /path: configuration-proposal-evidence\/configuration-proposal.json/);
  assert.doesNotMatch(configuration, /needs:|run: npm|node_modules|dependency-proposal\.mjs|(?:contents|pages|id-token|actions): write|self-hosted|secrets\./);
});
