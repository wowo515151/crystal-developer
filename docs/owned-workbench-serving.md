# Serve the owned workbench

From the project source directory, use Node 24 to build into a **new** directory.
The builder prints the output directory and the SHA-256 of its manifest.

```powershell
node scripts/build-owned-workbench.mjs ./owned-workbench-build
node scripts/serve-owned-workbench.mjs ./owned-workbench-build <manifest-sha256>
```

Replace `<manifest-sha256>` with the exact value printed by the builder.
The server prints `http://127.0.0.1:4173/crystal-developer/` when ready.
Open that address explicitly. Stop the server with Ctrl+C. The fixed origin
keeps the browser's IndexedDB project store at the same address across restarts.
If the port is occupied, the server fails rather than changing origins.

The server serves only files listed in the pinned build manifest. It checks
each file's size, hash and containment before accepting requests. The current
limit is 512 entries and 64 MiB of file content, with a 256 KiB manifest bound.
The existing loopback policy permits explicit PubChem and COD connections.
Opening the workbench does not acquire data. Source terms and native limits
still apply to any explicit acquisition.

The owned server accepts the workbench's fixed `library.mjs?cafes-fixed-native-v1`
import using the same checked bytes as `library.mjs`. An unlisted query returns
HTTP 404. This alias lets the whole workbench start in a build without
the optional orbital catalogue. It adds no field payload.

## Run a set of captured molecules

1. Search by name, formula or numeric CID. Choose a hit and click **Add CID
   to capture list**. Repeat across searches, or type 1–16 distinct IDs
   separated by commas in **Public CIDs**. The order here sets the result
   order. **Replace list with selected CID** reduces the list to a single
   entry. A successful edit clears the previous capture and results.
2. Choose **Capture SDF and identity metadata**. Check the
   captured properties for each ID. The workbench needs a matching SMILES
   entry for this calculation. Missing structure files have a separate status.
3. Choose MMFF94 under **Compatible solver**. Click **Check captured
   inputs** to see missing properties and identity
   hints in CID order. The check only reads the capture. A charged record,
   missing SDF dimension or several SMILES components deserves review even
   if the input fits. In a solver-enabled build, click **Run captured CIDs**
   to process the whole capture. Save any single study you want to keep
   first. Starting a batch clears its display.
4. Read results in request order. Each converged row shows the energy before
   and after minimization in kcal/mol. Expand the row for the input, generated
   XYZ coordinates and hashes. Review exclusions, failures and unfinished
   rows in the total. Only compare energies within the same input. An MMFF94
   conformer supplies no experimental or orbital evidence.
5. **Cancel batch** stops further solver requests. On completion or cancellation,
   click **Use CID … for study** on a converged row. This selects its exact
   result and clears any prior descriptor. The study display, atom indices and
   project save controls now refer to that molecule. Choose **Save completed
   study to selected project** to retain just this study and its entire source
   capture. Check all provider records before sharing. Selection alone starts
   no calculation and saves nothing.
6. Choose another result to switch studies. Editing the captured list or
   changing the CID or solver clears temporary rows. Use **Read studies from
   open project** and **Show saved study** to inspect a retained result
   without executing it.

### Compare a retained study with the installed build

Read saved studies and click **Show saved study**. Confirm the displayed CID
and inspect its prepared input. **Recalculate displayed CID** uses the
retained properties and the current browser worker. It makes no provider
request. **Cancel recalculation** discards the pending comparison. Changing
the saved selection or project clears it. Run and save controls for a new
study stay separate.

The workbench checks source and input hashes and compares method settings,
ordered atom labels, minimized energy and XYZ coordinates. The engineering
limits are 0.0001 kcal/mol for absolute energy difference and 0.000002 Å
for the largest absolute coordinate-component difference. Exact result
identity also requires the same result hash. The saved record has no
verified browser binary. A matching result cannot establish runtime
identity or independently qualify the model.

In the [hosted comparison](https://github.com/wowo515151/crystal-developer/actions/runs/51584891078),
Chrome reopened the saved study for CID 702, inspected the package and
rejected a changed copy. After explicit selection and a cancellation,
the fresh calculation reproduced the saved result digest. The maximum
coordinate difference and the energy difference were both zero for that
one study. Changing the selection cleared the pending comparison.

### Check a study before sharing

After choosing a row, enter generated atom indices, such as `0,1`, and
choose **Run distance descriptor**. Use **Save completed descriptor and
original study** to retain the link between the generated points and the
study. This action reuses the saved study when its content hash matches.

To examine an export, choose **Export inert project research package** and
**Inspect package without execution**. The JSON field contains the original
provider bodies for every companion in the saved study. Keep it private.
Review the study CID alongside the captured count. The inspector shows
entry availability, reasons for missing content, dependency declarations and
the declared replay limits. Editing the text clears the old inspection.
Rights assessment and trust in the producer require separate review.

The [worker measurements](mmff94-browser-workers.md) motivated serial reuse
within each batch. The batch discards its worker on failure and creates a
replacement for the next eligible molecule. One solver request has a
30-second timer. A two-minute timer covers the batch. Browser scheduling
can delay timers. The controller releases workers on completion or cancellation.

The [hosted panel check](https://github.com/wowo515151/crystal-developer/actions/runs/51579473822)
used synthetic captures in the emitted workbench. Four eligible inputs
matched the fresh-worker coordinates. One record lacked properties.
The 16-row case forced a message failure on the first input. A replacement
worker finished three others and the remaining twelve had no properties.
The check also cancelled after dispatch and replaced a capture in flight.
These fixtures exercise the interface independently of provider availability.

## Use the native workbench

1. Under **Project**, enter a title and select **Create project**. Keep the
   displayed project ID. To return later, use **Open project** at the same
   origin. The status identifies IndexedDB or an unsaved in-memory fallback.
2. Follow the guided source, process and cost steps. Save each source or
   reference explicitly. Review the assumptions before assessing a process or
   comparison. Unknown values stay unknown. The examples are synthetic and do
   not establish measured yield or actual cost.
3. To use a retained molecule, search and retrieve it explicitly, then use
   **Capture SDF and identity metadata** or **Acquire cohort**. Select the
   retained capture in the relevant chain. For Chain B, inspect the source,
   review the parameters and select **Run prepared capture** only when the
   fixed host is provisioned. Its default unavailable state explains the
   missing dependency. A provider CID does not establish source rights or
   physical identity. See [Chain B](chain-b-captured-ensemble.md) for its
   supported chemistry and host limits.
4. Save fresh chain evidence with the panel's project-save control. Use
   **Inspect saved evidence** in the project section to select a retained
   record. **Export saved project to text** shows the current portable JSON;
   keep a copy securely if you need a backup. It can contain source text.
   Browser storage is not a backup.
5. To examine a portable result, paste it into the matching chain's project
   field and inspect it. Inspection does not run a model or grant a native
   handle. For supported retained-source replay, select the saved source,
   prepare it separately, then explicitly recalculate. Save the fresh evidence
   and lineage together as a new revision. The original result remains intact. Missing or
   mismatched runtime identities make replay unavailable.

The [project guide](projects.md) describes revisions and storage limits.
[Chain D](chain-d-workbench.md), [Chain E](chain-e-workbench.md) and
[Chain F](chain-f-workbench.md) describe their independent inputs and limits.
The workbench's **Native study command console** supports the fixed synthetic
thermal interface. Choose a template, check its structure, then run it
explicitly. It does not enable the public R1 facade or execute source code.

## Native SDK and command inspection

The console accepts this request for capability discovery

```json
{"protocolVersion":1,"requestId":"agent:1","method":"getCapabilities","arguments":{}}
```

Choose **Read command reference** for the supported console methods. Its
response is local to the page. The [headless guide](headless.md) describes
the separate R1 facade and its activation limits.

The opt-in native Chain B SDK and serialized agent share the fixed host.
For an existing portable B project, an integration can inspect its text
without starting a calculation. In a Node 24 module at the source root

```js
import { readFile } from 'node:fs/promises';
import { inspectCapturedChainBProject } from './packages/sdk/src/chain-b-native.mjs';
const project = await readFile('saved-b-project.json', 'utf8');
const result = await inspectCapturedChainBProject(project);
console.log(result.trust);
```

Run that module with `node --experimental-strip-types <module.mjs>`. The
fixed command also accepts one serialized agent request on standard input.
For example, with `$project` set to the saved B JSON file in PowerShell

```powershell
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$text = Get-Content -Raw -Encoding utf8 $project
$request = @{ protocolVersion = 1; requestId = 'agent:inspect';
  method = 'studies.inspectCapturedChainBProject'; arguments = @(@{ project = $text }) }
$request | ConvertTo-Json -Depth 5 -Compress |
  node --experimental-strip-types apps/headless/commands/chain-b-captured.mjs
```

The response reports `ok` and either `value` or `error`. The fixed B host
requires separately provisioned, verified runtime assets for calculation;
inspection does not provision or execute them. The command accepts bounded
data, not an executable path. See the [B interface guide](chain-b-captured-ensemble.md)
for explicit run and replay contracts. The [E command guide](chain-e-native-command.md)
documents current and fixed historical build selection. Native interfaces do
not establish scientific validity, source rights, generated-compiler parity
or public deployment.

The [hosted static-serving check](https://github.com/wowo515151/crystal-developer/actions/runs/50580858845)
at `0507229` checked all 155 manifest routes, the fixed-origin CLI, headers and
negative integrity/containment cases. The preceding [run](https://github.com/wowo515151/crystal-developer/actions/runs/50580710258)
failed before serving because the owned headless output prefix was omitted.
Neither run launched a browser or requested provider data. This check does not
qualify browser storage, file transfer, deployment, scientific results or the
historical preview acceptance controls.

The separate [actual-host boot check](https://github.com/wowo515151/crystal-developer/actions/runs/50581477175)
at `01eaf26` loaded the unmodified server and 156-file build in stock Chrome.
It observed all ten shared view mounts, initial controls and the loaded source
study choices. The browser used a fresh temporary profile with external access
blocked. No project actions, scientific runs or provider requests were made.
This check covers startup markers only. It does not qualify pixels, storage
durability, file transfer or deployment.

## Restore a research package

Under **Project**, paste exported research-package text and select **Inspect
package**. Inspection checks integrity and displays declared dependencies without
running the contents. **Restore as new project** checks the current owned pack
and input-schema identities and writes a new project ID. Open it explicitly
after the committed ID is shown. Existing projects are never overwritten.
Imported evidence remains untrusted, and missing dependencies and replay
blockers remain visible. A restore does not execute, replay, or scientifically
qualify the package. If a write is not confirmed, try opening the displayed target
ID before retrying. Cancellation can prevent a pending commit but cannot undo a committed
project.

The explicit restore uses the shared bounded import staging service. It checks
the exact UTF-8 transfer hash and byte count and submits contiguous UTF-16
chunks before the inert new-project commit. Staging failures leave the active
project unchanged. Cancellation cannot undo a commit that has already completed.
