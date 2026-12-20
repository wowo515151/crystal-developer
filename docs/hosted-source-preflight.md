# Hosted source preflight

Run from the repository root with Git and the project's Node version.

~~~sh
node scripts/verify-indexed-source-profile.mjs --reviewed d-model-failure
node scripts/verify-indexed-source-profile.mjs --reviewed candidate-proposals
node scripts/verify-indexed-source-profile.mjs --profile solver-pipeline/hosted-NAME/profile.json
~~~

The reviewed mode checks the named immutable commit, exact profile SHA-256,
member counts, canonical Git blobs, schema-directory coverage and the pinned
native generator's declared inputs. It reads local Git objects only. Missing
objects fail without fetching. Later working-tree changes do not change the
historical proof.

The profile mode checks the proposed profile against stage zero of the index.
It does not establish a reviewed identity or complete schema coverage. Add a
reviewed snapshot only after reviewing its actual membership and consumer
scope. The fixed names and hashes live in the helper.

These checks do not run the listed files, qualify their runtime behavior,
authorize a hosted job or establish scientific results. The structural
consumer check covers the pinned native generator's directory and literal
inputs. A changed generator or new consumer needs its own review.
