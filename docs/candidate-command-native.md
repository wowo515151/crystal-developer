# Isolated native candidate command

The existing owned-workbench emitter builds the base. `scripts/build-candidate-native.mjs` adds the two pinned first-party command and SDK-agent modules to a new output directory. The build receipt binds the base manifest, source profile and emitted modules. Use only an authorized native environment.

The emitted `apps/headless/commands/candidate-proposals.mjs` accepts `generate` or `agent` and reads one bounded UTF-8 JSON value from standard input. Generate accepts the same parent, policy, run, seed and budget request as the owned workbench. Agent accepts protocol version 1, a request ID, method `candidates.generate` and an arguments array containing that request. The response carries the request identity and an explicit success or safe error.

The isolated agent dispatches the serialized request to the same native service. It does not publish a production guest capability or change the global registry. Unknown selections, caller-supplied authority and excess budgets fail. After static imports initialize, the command denies and counts calls to its replacement `fetch`. The observed zero applies to that service phase. Import-time activity and OS-wide networking are outside this counter.

The [hosted receipt](verification/candidate-command-native-20261220.json) records separate command and agent processes matching the earlier [owned UI and SDK result](verification/candidate-proposals-native-20261220.json). The exercised candidate remains hypothetical and unrelaxed. No measured property, stability, synthesis, novelty, phase selectivity or producer eligibility is established.
