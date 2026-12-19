# Chain D native SDK and agent interface

The opt-in R1 profile exposes `studies.runChainD` and `studies.inspectChainDProject` through the native broker. The host and agent methods are `runChainD` and `inspectChainDProject`. The default registry retains unavailable status until the R1 profile and native handlers are supplied.

Run requests name the declared `line` or `coincident` fixture, ordered unique `siteIds`, a positive `cutoffAngstrom` up to 100 and a `modeCount` below the selected site count. The service binds the host-owned source and uses the existing Chain D executor. It preserves source-to-model mapping and strict distance-cutoff contacts. A disconnected or coincident selection can fail in the chain result.

The returned project contains native evidence. Inspection accepts bounded portable JSON and returns integrity-checked, untrusted evidence without running the model. Neither route accepts arbitrary coordinates, code or source authority. Relative network values are uncalibrated and do not establish physical frequencies, trajectories or transport.

The parity test is intended for the guarded hosted verification path. It compares the controller, SDK broker and host/agent results, and covers invalid requests, cancellation, idempotency and inert tamper rejection. Source generation alone does not establish that these checks passed.
