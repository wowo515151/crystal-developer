# Chain F native SDK and host commands

The candidate R1 profile exposes `studies.runChainF` and
`studies.inspectChainFProject`. The corresponding host and agent commands
are `runChainF` and `inspectChainFProject`. The global registry leaves these
capabilities unavailable by default.

`runChainF` accepts an object with `studyId` and `unknowns`. The study ID must
be `synthetic:reference:pellet-a` or `synthetic:reference:pellet-b`. Supply
`unknowns` as an array of unique values from `conversion`, `recovery`,
`acceptance`, `energy` and `prices`. An empty array uses the declared baseline.
The host reuses its verified synthetic tutorial catalogue and the existing
Chain F service, executor, economics and project codec. Requests cannot supply
source records or executable code.

The result contains `trust: "native-produced"`, `evidence` and a portable
`project` string. Pass `{ project }` to the inspection method to obtain
`integrity-checked-untrusted` evidence and the retained project string.
Inspection validates the saved bindings without rerunning the study or issuing
native authority. The inspected string is captured before asynchronous work so
later mutation of the request cannot change the returned project.

The fictional baseline costs are CAD 35 and CAD 40 per kg accepted,
respectively. The tested missing recovery, acceptance, energy and prices remain
unknown and unrankable. These figures do not establish physical feasibility or
market prices.

The [hosted qualification](https://github.com/wowo515151/crystal-developer/actions/runs/50545387172)
passed at `5fd1d08b80bc744ee435f4b82b9d646453e46277`. It compared the direct
service and controller with the SDK bridge, host and agent under a global
test-only `randomUUID` substitution. Production UUID variability and uniqueness
were not qualified. The check covers the project-string snapshot regression
and inert inspection. Browser deployment, compiler, isolation, full SDK,
WorkbenchSession and in-flight cancellation remain unqualified by this run.
The broader Chain F, 95-task and holistic acceptance scope remains incomplete.
