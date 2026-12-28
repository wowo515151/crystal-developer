# Source SDK evidence discovery

### campaigns.discovery.attrition

Use `discovery-attrition-native.mjs#reportDiscoveryAttrition` or
`discovery-attrition-agent.mjs#dispatchDiscoveryAttritionAgent` with one argument containing
`evidence`. The [ordered example](discovery-attrition.md) adds `studyRows` and `studyPlan` to
check campaign SHA-256, identities and point order. Without rows the review is absent.
No host inventory, run handle or provider is needed.

The [native and serialized comparison](native-evidence-parity.md) records
successful value comparisons, malformed cases, the empty-inventory outcomes
and the two adapters withheld after import review. It distinguishes the two
reference operations and the absorber reader’s public error translation.

Open the [native query guide](native-catalogue-query.md) and follow its source-only contract link. The [machine-readable reference](native-evidence-contracts.json) describes thirteen source-only methods and sixteen call shapes. The reference freeze, selection and preflight share one serialized name. This inventory covers the selected evidence readers only. Other source adapters and the synthetic catalogue query retain their own contracts.

The public [contract registry](../packages/contracts/registry.json) marks host.getApiReference unavailable. Its availability field and the [site renderer](../scripts/site-documentation.mjs) control published discovery. The source reference cannot activate a hosted SDK, JSON console, browser method, command-line route, or agent operator. It has no handler map, loader, remote URL or registration hook.

### campaigns.discovery.summary

Use `discovery-attrition-native.mjs#exportDiscoverySummary` or the separate
serialized method `campaigns.discovery.summary` for a copyable pooled result.
It accepts the same one-object argument as the detailed reader. Requested and
completed counts appear together only when at least five requests are completed
and at least five remain; otherwise both are withheld. It includes no record,
class or diagnostic breakdown and makes no rights or scientific claim. Its
wire response uses the fixed request ID `summary` to avoid echoing a private
caller identifier. This source-only method does not change or replace the
private detailed `campaigns.discovery.attrition` SDK contract.

## Find a method without invoking it

Read the checked local JSON as data. Use the exact method and operation. This example accepts only a bounded response already held by the caller.

```js
const reference = JSON.parse(localReferenceText);
const found = reference.methods.filter(item => item.method === 'catalogue.periodic-reference-freeze' && item.operation === 'preflight');
if (found.length !== 1) throw Error("No unique source contract");
const { native, serialized, argumentKeys, errorCodes, example } = found[0];
```

Never use a request string or a path from a report for import or execution. The module paths below resolve relative to [SDK source](../packages/sdk/src/). An operator who deliberately imports a reviewed first-party entry can call the named native export with its object and optional AbortSignal. For a serialized call, pass JSON text and the optional signal to the matching dispatcher. Await either result. Only the returned text from a dispatcher needs JSON parsing. Native rejection can throw. Each listed example is intentionally missing its sole argument and exercises the rejection boundary. It is never a scientific fixture.

The exact v1 request has protocolVersion 1, requestId (use study1), method and arguments containing exactly one object. Use only the listed argument keys. A successful response contains protocolVersion, requestId, method, ok true and value. A rejected command returns ok false and error with code, message and diagnostics in place of value. Request correlation may fall back to invalid-request if validation failed before binding. Match the code exactly. An accepted envelope may contain rejected rows, missing evidence or withheld results.

## Bindings and responses

Each link opens the authoritative nested contract, including identity, exact field checks, bounds and output branches. Retain input digests, units, selection order and uncertainty fields. The symbols use source names. No generic host dispatcher is implied.

### catalogue.electronic-chooser

Filter indexed structures by exact identity and inspect declared output coverage. A filename match is not a verified orbital.

**Native** [retained-electronic-chooser-native.mjs#inspectRetainedElectronicChooser](../packages/sdk/src/retained-electronic-chooser-native.mjs)  
**Serialized** [retained-electronic-chooser-agent.mjs#dispatchRetainedElectronicChooserAgent](../packages/sdk/src/retained-electronic-chooser-agent.mjs)  
**Argument** mode, output, scope, structureId · record-first or method-first; scope is availability,formula,text  
**Result** [retained-electronic-chooser@1](../apps/headless/src/retained-electronic-chooser.ts)  
**Envelope failures** VALIDATION_FAILED, CANCELLED, RESOURCE_LIMIT, DATA_CORRUPT

### catalogue.electronic-eligibility

Check candidate prerequisites against the installed pack. A matching ID cannot replace the structure digest.

**Native** [retained-electronic-eligibility-native.mjs#inspectRetainedElectronicEligibility](../packages/sdk/src/retained-electronic-eligibility-native.mjs)  
**Serialized** [retained-electronic-eligibility-agent.mjs#dispatchRetainedElectronicEligibilityAgent](../packages/sdk/src/retained-electronic-eligibility-agent.mjs)  
**Argument** candidateFileId, electronicInputs, externalCell, pack, sourceArticle, structureId, structureSHA256 · one selected retained source and candidate  
**Result** [eligibility assessment plus sources](../apps/headless/src/retained-electronic-eligibility.ts)  
**Envelope failures** VALIDATION_FAILED, CANCELLED, RESOURCE_LIMIT, STALE_SELECTION, NOT_FOUND, UNSUPPORTED_CAPABILITY

### catalogue.periodic-orbital-coverage

Read rows for one exact periodic selection, projection method and source. Missing state evidence remains missing.

**Native** [periodic-orbital-coverage.mjs#inspectPeriodicOrbitalCoverage](../packages/sdk/src/periodic-orbital-coverage.mjs)  
**Serialized** [periodic-orbital-coverage.mjs#dispatchPeriodicOrbitalCoverageAgent](../packages/sdk/src/periodic-orbital-coverage.mjs)  
**Argument** candidates, selection · 1..32 candidates  
**Result** [periodic-orbital-coverage@1](../packages/sdk/src/periodic-orbital-coverage.mjs)  
**Envelope failures** VALIDATION_FAILED, CANCELLED, RESOURCE_LIMIT

### catalogue.periodic-subspace-review

Review complete degenerate groups. Inspect rows, reasons and comparison before interpreting withheld or review-only status.

**Native** [periodic-subspace-review.mjs#inspectPeriodicSubspaceReview](../packages/sdk/src/periodic-subspace-review.mjs)  
**Serialized** [periodic-subspace-review.mjs#dispatchPeriodicSubspaceReviewAgent](../packages/sdk/src/periodic-subspace-review.mjs)  
**Argument** records, selection · exactly 2 records  
**Result** [periodic-subspace-review@1](../packages/sdk/src/periodic-subspace-review.mjs)  
**Envelope failures** VALIDATION_FAILED, CANCELLED, RESOURCE_LIMIT

### catalogue.periodic-transport-review

Review state-point mesh declarations and pairs. Metadata comparison does not certify convergence.

**Native** [periodic-transport-review.mjs#inspectPeriodicTransportReview](../packages/sdk/src/periodic-transport-review.mjs)  
**Serialized** [periodic-transport-review.mjs#dispatchPeriodicTransportReviewAgent](../packages/sdk/src/periodic-transport-review.mjs)  
**Argument** reports, selected · 1..8 reports  
**Result** [periodic-transport-review@1](../packages/sdk/src/periodic-transport-review.mjs)  
**Envelope failures** VALIDATION_FAILED, CANCELLED, RESOURCE_LIMIT

### catalogue.periodic-reference-freeze · freeze

Commit supplied protocol metadata and obtain freezeSHA256. No reference acquisition.

**Native** [periodic-reference-freeze.mjs#freezeBandReferenceProtocol](../packages/sdk/src/periodic-reference-freeze.mjs)  
**Serialized** [periodic-reference-freeze.mjs#dispatchPeriodicBandReferenceAgent](../packages/sdk/src/periodic-reference-freeze.mjs)  
**Argument** operation, protocol · operation = freeze  
**Result** [band-reference-freeze@1](../packages/sdk/src/periodic-reference-freeze.mjs)  
**Envelope failures** VALIDATION_FAILED, CANCELLED, RESOURCE_LIMIT, MANIFEST_MISMATCH, INVALID_LOCK, REUSED_REFERENCE_FILE

### catalogue.periodic-reference-freeze · preflight

Inspect a supplied protocol, retained commitment, material coverage and exclusions. Coverage is separate from comparison eligibility: predictions and independently verified extrema provenance are absent, and no score is computed. Search vectors are checked against the declared extrema and any coincident requested point, but they do not prove an independent or exhaustive search.

**Native** [periodic-reference-freeze.mjs#preflightBandReference](../packages/sdk/src/periodic-reference-freeze.mjs)  
**Serialized** [periodic-reference-freeze.mjs#dispatchPeriodicBandReferenceAgent](../packages/sdk/src/periodic-reference-freeze.mjs)  
**Argument** operation, request · operation = preflight; request = expectedFreezeSHA256,observations,protocol; 0..4 observations  
**Result** [band-reference-preflight@1](../packages/sdk/src/periodic-reference-freeze.mjs)  
**Envelope failures** VALIDATION_FAILED, CANCELLED, RESOURCE_LIMIT, MANIFEST_MISMATCH, INVALID_LOCK, REUSED_REFERENCE_FILE

### catalogue.periodic-reference-freeze · select

**Native** [periodic-reference-freeze.mjs#selectPeriodicBandReferencePoints](../packages/sdk/src/periodic-reference-freeze.mjs)
**Serialized** [periodic-reference-freeze.mjs#dispatchPeriodicBandReferenceAgent](../packages/sdk/src/periodic-reference-freeze.mjs)
**Argument** operation, manifestText, selection · selection = geometrySHA256, materialId, structureId
**Result** [periodic-reference-point-selection@1](../packages/sdk/src/periodic-reference-freeze.mjs)
**Scope** The exact original manifest bytes must match the pinned digest. One retained structure and geometry digest select its thirteen frozen coordinate requests. No energies are accepted and no score is computed.
**Envelope failures** VALIDATION_FAILED, CANCELLED, RESOURCE_LIMIT, MANIFEST_MISMATCH

### catalogue.periodic-reference-freeze · select-retained

**Native** [periodic-reference-freeze.mjs#selectRetainedPeriodicBandReferencePoints](../packages/sdk/src/periodic-reference-freeze.mjs)
**Serialized** [periodic-reference-freeze.mjs#dispatchPeriodicBandReferenceAgent](../packages/sdk/src/periodic-reference-freeze.mjs)
**Argument** operation, manifestText, materialId, expectedStructureSHA256
**Result** `retained-periodic-reference-point-selection@1`
**Scope** Resolves only an exact registered ID through the fixed retained headless catalogue. Rereads the source structure and matches exact structure ID, full lattice, site count and caller-pinned source bytes. Returns all thirteen frozen ordered fractional points and request IDs. Its source `structureSHA256` and `frozenGeometrySHA256` remain separate. No energy is supplied or score computed. There is no composition fallback or external fetch.
**Envelope failures** VALIDATION_FAILED, CANCELLED, RESOURCE_LIMIT, MANIFEST_MISMATCH

### catalogue.dftb-parameter-preflight

Inspect directional parameter-pair coverage. Read results and executionAvailable separately.

**Native** [dftb-parameter-preflight.mjs#inspectDFTBParameterCoverage](../packages/sdk/src/dftb-parameter-preflight.mjs)  
**Serialized** [dftb-parameter-preflight.mjs#dispatchDFTBParameterCoverageAgent](../packages/sdk/src/dftb-parameter-preflight.mjs)  
**Argument** lookup, releases, selections · 1..12 selections; at most 8 releases; lookup.by = structure or release  
**Result** [dftb-parameter-preflight@1](../packages/sdk/src/dftb-parameter-preflight.mjs)  
**Envelope failures** VALIDATION_FAILED, CANCELLED, RESOURCE_LIMIT, NOT_FOUND

### catalogue.materials-cloud-products

Review normalized product declarations for matching phase and calculation. Received and retained counts differ under truncation. Files remain unverified.

**Native** [materials-cloud-product-inventory.mjs#inspectMaterialsCloudProducts](../packages/sdk/src/materials-cloud-product-inventory.mjs)  
**Serialized** [materials-cloud-product-inventory.mjs#dispatchMaterialsCloudProductsAgent](../packages/sdk/src/materials-cloud-product-inventory.mjs)  
**Argument** candidates, purpose, retain, selection · 0..32 candidates; purpose = local-review or public-redistribution; retain integer 1..32  
**Result** [materials-cloud-supplied-products@1](../packages/sdk/src/materials-cloud-product-inventory.mjs)  
**Envelope failures** VALIDATION_FAILED, CANCELLED, RESOURCE_LIMIT

### orbitals.levels.inspect

Inspect reported levels, occupations, channels and reasons under the chosen charge and spin. Frontier identity may be unresolved.

**Native** [molecular-levels-native.mjs#inspectMolecularLevels](../packages/sdk/src/molecular-levels-native.mjs)  
**Serialized** [molecular-levels-agent.mjs#dispatchMolecularLevelsAgent](../packages/sdk/src/molecular-levels-agent.mjs)  
**Argument** report, selection · one bound selection and report  
**Result** [molecular-level-inspection (kind), schemaVersion 1](../packages/sdk/src/molecular-levels-native.mjs)  
**Envelope failures** VALIDATION_FAILED, CANCELLED, RESOURCE_LIMIT, STALE_STUDY, UNSUPPORTED_CAPABILITY, ELECTRON_COUNT, SPIN_CAPACITY, SPIN_CONFLICT

### catalogue.absorber-study

Check each ordered point for finite-band or fixed-model reports. No interpolation, ranking or achieved efficiency claim.

**Native** [absorber-study.mjs#createAbsorberStudy.inspect](../packages/sdk/src/absorber-study.mjs)  
**Serialized** [absorber-study.mjs#createAbsorberStudy.dispatch](../packages/sdk/src/absorber-study.mjs)  
**Argument** selections · 1..128 selections of binding,route,thicknessesM; 1..64 thicknesses per selection; at most 512 points; <=8192 point-record checks  
**Result** [absorber-evidence-study@1](../packages/sdk/src/absorber-study.mjs)  
**Envelope failures** VALIDATION_FAILED, CANCELLED, RESOURCE_LIMIT

### catalogue.thermoelectric-screen

Review ordered transport rows at exact conditions. Input uncertainty remains unpropagated. Conditional power factor may coexist with unknown ZT.

**Native** [thermoelectric-screen.mjs#createThermoelectricScreen.inspect](../packages/sdk/src/thermoelectric-screen.mjs)  
**Serialized** [thermoelectric-screen.mjs#createThermoelectricScreen.dispatch](../packages/sdk/src/thermoelectric-screen.mjs)  
**Argument** selections · 1..32 selections of recordId,target  
**Result** [thermoelectric-selection-screen@1](../packages/sdk/src/thermoelectric-screen.mjs)  
**Envelope failures** VALIDATION_FAILED, CANCELLED, RESOURCE_LIMIT

## Two bounded source examples

The two host-created readers require separate independently retained records and review receipts. Each factory takes exactly {retention,records}. The request cannot issue custody. In these empty-host examples the absorber row has an excluded point or invalid selection and the transport row lacks a retained record. Neither example reads a provider or evaluates a model.

```js
import {createAbsorberStudy} from '../packages/sdk/src/absorber-study.mjs';
import {createThermoelectricScreen} from '../packages/sdk/src/thermoelectric-screen.mjs';
const host = {retention:[],records:[]};
const solar = await createAbsorberStudy(host);
const transport = createThermoelectricScreen(host);
const binding = {candidateId:'a',phaseId:'p',inputSHA256:'1'.repeat(64),temperatureK:303,orientation:'isotropic-polycrystal',spectrumSHA256:'2'.repeat(64),methodSHA256:'3'.repeat(64)};
const request = {selections:[{binding,route:'finite-band',thicknessesM:[1e-6]}]};
const native = await solar.inspect(request);
const packet = {protocolVersion:1,requestId:'study1',method:'catalogue.absorber-study',arguments:[request]};
const received = JSON.parse(await solar.dispatch(JSON.stringify(packet)));
const withheld = await transport.inspect({selections:[{recordId:'absent',target:{}}]});
```

See [absorber evidence](absorber-study.md) and [transport selection](thermoelectric-screen.md) for full host pins. Empty inventory is an explicit coverage gap. Catalogue reason codes are local to their method. For example NO_RECORD describes an absent absorber match, FIXED_CONDITION_ONLY marks a different model thickness and MISSING_RETAINED_RECORD identifies a missing transport pin. HOLDOUT_EXCLUDED identifies a reserved transport source. Coverage, admission, reuse and scientific qualification remain separate decisions. No source receipt, held-out qualification, license, model version, external runtime or observed speed is established here.
