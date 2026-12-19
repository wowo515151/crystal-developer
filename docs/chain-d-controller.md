# Chain D focused network view

Run `node scripts/serve-chain-d.mjs` from the source root or open Relative network from the local research hub. The view uses the native Chain D controller and existing GNM implementation. Only declared synthetic site fixtures are available.

Enter site IDs in model order, a cutoff in angstroms and the number of positive modes. The presets populate these controls without executing. Retained results show source IDs and indices, model indices, strict-cutoff edges, step receipts and model metrics. A distance equal to the cutoff is excluded.

The line fixture at cutoff 2 has path eigenvalues 1 and 3 and full positive-mode relative fluctuations 5/9, 2/9 and 5/9 in site order. At cutoff 2.01 the complete graph has positive eigenvalues 3 and 3 and fluctuations 2/9 at each site. Splitting the degenerate pair with one mode withholds the model. Disconnected or coincident selections also withhold it.

Contacts are spatial model edges, not chemical bonds. Eigenvalues and fluctuations are relative and uncalibrated. They do not establish physical frequencies, trajectories or transport. Cancellation supersedes pending publication and retains the prior result. Computation remains cooperative on the host thread.

Copy or paste project JSON to retain or inspect a result. Reopening verifies lineage and returns untrusted evidence without running the model or granting native export authority. The controller can re-export the original imported text.

Native tests cover analytical cases, withheld outputs, generation races, inert reopening and fixed module routes. `node scripts/capture-chain-d-controller.mjs` captures representative synthetic projects and a summary. This slice has no browser interaction proof or scientific, SDK, full workbench or release qualification.
