# PubChem chemical identity companion

The owned workbench can explicitly retrieve SDF and computed identity metadata
for 1–16 distinct positive CIDs. The original SDF loader and legacy capture
shape remain available. The companion is `pubchem-chemical-identity-capture@1`.
It retains exact valid UTF-8 response text and SHA-256, retrieval URL and UTC
time, embedded CID checks, SDF dimension and client-attempt outcomes. A 3D
404 can lead to the maintained client's 2D fallback. A received empty/not-found
body is retained with its attempt when within the capture budget. Failure and
unattempted outcomes remain visible for every selected CID. Cancellation and
provider backoff stop subsequent requests. The shared client uses fixed
PubChem URLs, omitted credentials, redirect rejection, bounded bodies and a
shared start gate.

The property request selects `SMILES`, `ConnectivitySMILES`, `InChIKey`,
`MolecularFormula` and `Charge`. The two SMILES fields remain separate and
missing fields remain null. A matching CID establishes only the provider's
association. Hydrogen, charge, stereo, normalization and atom mapping have
not been reconciled between representations. No native chemical graph,
physical specimen, B admission or scientific validation follows.

The workbench can explicitly append the companion to the selected project's
authored records through the existing revision-checked save. This does not
grant rights to redistribute it. The SDK's `inspectPubChemIdentityCapture`,
the `pubchem.identity.inspect` agent method and the emitted native command
`apps/headless/commands/pubchem-identity.mjs` in `inspect` or `agent` mode
verify bounded content and associations as untrusted data. They do not fetch,
execute a chemical model or issue native authority. The command reads JSON
from standard input. Imported records remain inert.

## Source and rights

The [PUG REST documentation](https://pubchem.ncbi.nlm.nih.gov/docs/pug-rest)
describes property and structure retrieval. The [programmatic access
guidance](https://pubchem.ncbi.nlm.nih.gov/docs/programmatic-access) describes
provider limits. The [NCBI policies](https://www.ncbi.nlm.nih.gov/home/about/policies/)
distinguish government-created information from contributed material and do
not grant unrestricted rights to all molecular data. Check the individual
source terms before redistribution. This implementation does not collect
third-party annotations.

The bounded public status cohort selects [water, CID 962](https://pubchem.ncbi.nlm.nih.gov/compound/962)
and [ethanol, CID 702](https://pubchem.ncbi.nlm.nih.gov/compound/702).
Their pages identify computed descriptors as PubChem-supplied. The hosted
status command emits only IDs, URLs, timestamps, hashes, field presence and
outcomes. It does not retain or publish raw live bodies or chemical values.
The fixture cohort uses authored transport data unrelated to real structures.
Neither cohort grants rights to other records or validates a chemical model.

## Hosted evidence

The [public status run](https://github.com/wowo515151/crystal-developer/actions/runs/50676009830)
at `1a492077ac5daf588f235f7c20990c73b9269d6f` captured 3D SDF and all
requested property fields for CIDs 962 and 702. Both representations matched
the requested CID. The status output contains response hashes, timestamps,
URLs and field presence only. Raw live bodies were transient and were neither
published nor durably retained. This observation supplies no atom-map or
physical qualification.

The [synthetic fixture run](https://github.com/wowo515151/crystal-developer/actions/runs/50676698128)
at `6843a23126709bfe7a70bfd458ae319c40c8657b` exercised the actual owned
workbench capture and revision-checked save, emitted SDK/agent/CLI inspection,
legacy SDF preservation, 3D-to-2D fallback, mismatched and missing fields,
invalid UTF-8, tamper rejection, pre-abort and stop after a rate limit.
Native inspection and CLI/agent results matched exactly. The UI used the same
authored transport bodies and matched their response hashes; independent
retrieval timestamps differ. The fixture made no live provider requests.

The earlier fixture runs [50675977530](https://github.com/wowo515151/crystal-developer/actions/runs/50675977530)
and [50676399731](https://github.com/wowo515151/crystal-developer/actions/runs/50676399731)
failed on a duplicate verifier binding and a readiness lookup before the view
was mounted, respectively. Their histories remain separate from the successful
cohort. These checks do not establish in-flight cancellation, full chemical
identity validation or a general provider availability guarantee.
# Explicit data commands

The [PubChem data agent](pubchem-data-agent.md) exposes explicit search and
selected-CID capture. Identity inspection remains inert.

