import test from 'node:test';
import assert from 'node:assert/strict';
import { assertReleaseBinding, assertPublisherArtifact } from '../../scripts/release-binding.mjs';
import { releaseFixture, rebuildFixture, publisherFixture, releaseNegativeCases, publisherNegativeCases } from './release-fixtures.mjs';
test('valid trusted synthetic release and artifact bindings pass', () => {
  const fixture = releaseFixture(); assertReleaseBinding(fixture, fixture.expected);
  const artifact = publisherFixture(); assertPublisherArtifact(artifact.metadata, artifact.expected);
});
for (const [name, mutate, resign, error] of releaseNegativeCases) test(name, () => {
  const fixture = releaseFixture(); mutate(fixture); if (resign) rebuildFixture(fixture);
  assert.throws(() => assertReleaseBinding(fixture, fixture.expected), error);
});
for (const [name, mutate, error] of publisherNegativeCases) test(name, () => {
  const fixture = publisherFixture(); mutate(fixture.metadata); assert.throws(() => assertPublisherArtifact(fixture.metadata, fixture.expected), error);
});
