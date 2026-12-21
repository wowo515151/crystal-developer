# Hosted source preflight

Run from the repository root with Git and the project's Node version.

~~~sh
node scripts/verify-reviewed-source-profile.mjs d-model-failure
node scripts/verify-reviewed-source-profile.mjs candidate-proposals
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
scope. The fixed names and hashes live in the reviewed-snapshot helper.

For a consumer that requires an entire tracked directory, opt in to exact
coverage with `--tree-prefix packages/contracts/schemas/v1/`. Repeat the flag
for additional required directories. The check compares profile members with
the same index or `--commit` tree used for blob verification, rejecting
missing, extra and non-regular members. It requires a nonempty tree. Omit the
flag for intentionally partial profiles. It does not infer consumer needs or
change the reviewed-snapshot helper's existing schema checks.

For an owned-workbench browser profile, the optional consumer check binds the
selected workflow's literal profile and runner pins and checks every input in
the owned-workbench manifest against the same canonical Git bytes. For example

~~~sh
node scripts/verify-indexed-source-profile.mjs --profile solver-pipeline/hosted-declared-detector-browser/profile.json --commit 86bcc9a70f678306f73b18a3c0eb1214987386c0 --workflow .github/workflows/declared-detector-browser.yml --workbench --sha-pinned
~~~

Omit `--commit` to inspect the index. `--sha-pinned` explicitly selects the
existing SHA-256-only profile format; Git blob identities are still computed
and checked, and any supplied Git blob pin must match. Without it, each row
must carry a Git blob pin. For a workflow invoking a literal runner without a
runner SHA variable, also supply its reviewed `--runner` and `--runner-sha256`.
The workflow check recognizes the maintained literal forms and fails on an
ambiguous binding. It does not interpret arbitrary workflow expressions or
discover new inputs.

For a selected browser fixture, add `--fixture apps/web/...mjs` together with
the runner binding. The check compares the fixture's literal POST route with
the runner's literal accepted route in the same verified profile. Missing,
ambiguous or different routes fail. This source check does not establish that
the browser reaches the route.

When a selected workflow contains literal file or asset length guards, the
workflow check also compares them to the verified profile counts. Conflicting,
unsupported or repeated length guards fail. Workflows without literal length
guards retain the other checks.

These checks do not run the listed files, qualify their runtime behavior,
authorize a hosted job or establish scientific results. The structural
consumer check covers the pinned native generator's directory and literal
inputs. A changed generator or new consumer needs its own review.
