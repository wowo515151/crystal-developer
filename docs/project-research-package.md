# Native project research package adapter

`createProjectResearchPackage` seals the existing `ProjectStore.export()` text
as an inert evidence string, alongside latest source/input snapshots serialized
as exact JSON text. It does not canonicalize or rewrite native revision, run or
input hashes. ProjectStore retains artifact summaries, not event logs or
artifact bodies. An optional trusted capture callback receives deeply frozen
runs from that exact exported snapshot. The live workbench can include authorized,
hash-verified artifact envelopes and retained event pages; absent historical
records remain explicitly unavailable. Exact pack/model identity hashes
are retained in dependency evidence, while missing payload bytes remain unknown
and dependencies are unavailable. Host runtime/inventory declarations are
recorded as declarations only; rights and scientific qualification are not
assessed. Package completeness remains incomplete.

`restoreProjectResearchPackageInert` validates package and entry integrity,
checks source/input text against the embedded native project, then calls
`ProjectStore.import` with the existing exact pack/schema/input precommit gate.
It returns `executed:false`, `replayPerformed:false`, and dependency blockers.
No source runs and no artifact/model bodies are reconstructed. Missing native
compatibility blocks import before storage commit; missing replay dependencies
do not prevent inert preservation when the native project itself is compatible.

The manual `project-import-precommit` hosted checker exercises native store
roundtrip, hash/key-order preservation, tamper rejection and explicit missing
content/dependency states. Its artifact contains metadata only. No browser
replay, runtime/model loading, rights clearance or scientific qualification is
claimed.

Live capture has separate 512 KiB aggregate limits for events and artifacts,
within the existing 2 MiB package limit. Captured artifact envelopes preserve the
original summary, source, provenance, format, row type, value and observed storage
durability. The full native payload hash and value byte count are verified before
inclusion; they have different scopes from package-entry integrity. Memory-only
payloads can be included when accessible. Coverage records identify omissions,
and event-ring gaps and partial history remain explicit. Capturing retained data
does not grant redistribution rights or make runtime/model dependencies available.

The visible R1 package controls additionally wrap the unchanged validated JSON
package in a deterministic stored ZIP for multi-entry transport. ZIP import
reconstructs and stages that same canonical JSON through the existing inert
validator and native precommit restore. Exact original ZIP bytes are retained in
a separate same-origin browser store, keyed to the new project and checked
against its native archived package ID/digest before download. This sidecar is
user-provided inert data; it does not change native project state or package
completeness and disappears when browser storage is cleared. ZIP support does
not complete CD-074–076 or enable replay.

## Inspect missing dependencies after inert import

The file control displays exact missing kind, ID and version after a successful
import. A missing native-history declaration has unknown package payload hash
and size. A reference-only descriptor retains its declared payload metadata.
Native pack/model identity hashes and package-entry payload hashes have
different scopes.

The v1 controller reply contains the count and blockers, and its fixed schema
does not carry descriptors. An application-owned integration can inspect the
same verified original text with `inspectImportedResearchPackageDependencies`
in `packages/projects/src/research-package-dependencies.ts`. Keep the exact
staged text, or read the original archive after opening the imported project
with `readImportArchive`. Verify chunk offsets, project/package identity,
length and SHA-256 against the import reply before inspecting. A memory-only
import may lack a retained archive.

For example, given the controller `api`, exact UTF-8 JSON text `text`, and
the owned TypeScript helper in an application integration:

```ts
import { inspectImportedResearchPackageDependencies } from './packages/projects/src/research-package-dependencies.ts';
import type { ResearchPackage } from './packages/projects/src/research-package.ts';

const bytes = new TextEncoder().encode(text);
if (!bytes.length || bytes.length > 2_097_152) throw new Error('Package size');
const digest = await crypto.subtle.digest('SHA-256', bytes);
const sha256 = [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
const stage = await api.stageImport({ format: 'crystal-research-package', version: 1, bytes: bytes.length, sha256 });
if (stage.nextOffsetUTF16 !== 0 || stage.receivedBytes !== 0 || stage.maxChunkUTF16 < 2 || stage.maxChunkUTF16 > 65536)
  throw new Error('Invalid stage');
for (let offset = 0; offset < text.length;) {
  let end = Math.min(offset + stage.maxChunkUTF16, text.length);
  const last = text.charCodeAt(end - 1), next = text.charCodeAt(end);
  if (end < text.length && last >= 0xd800 && last <= 0xdbff && next >= 0xdc00 && next <= 0xdfff) end--;
  if (end <= offset) throw new Error('Invalid chunk size');
  const page = await api.writeImportChunk({ handle: stage.handle, offsetUTF16: offset, text: text.slice(offset, end) });
  if (page.handle !== stage.handle || page.nextOffsetUTF16 !== end || page.complete !== (end === text.length))
    throw new Error('Invalid chunk response');
  offset = end;
}
const result = await api.importResearchPackage({ handle: stage.handle });
if (!result.imported || result.executed || result.replayPerformed ||
    result.transferSHA256 !== sha256 || result.transferBytes !== bytes.length) throw new Error('Invalid import result');
const dependencies = inspectImportedResearchPackageDependencies(JSON.parse(text) as ResearchPackage);
if (dependencies.length !== result.missingDependencyCount) throw new Error('Inspection count mismatch');
// Inspect dependencies and result.replayBlockers. No replay has been performed.
```

The helper expects a successfully imported, byte-bound package. It does not
validate native project hashes or authorize replay. Exact-version replay
requires separately available compatible runtime, data and model identities
and an explicit run; the current profile does not establish full replay.
# Declared native source identities

`inspectResearchPackageDeclaredIdentities` projects the embedded native history's
data-pack manifest and model declaration pins for the package inspector. These
are untrusted source declarations, not hashes of embedded payloads, legal
decisions or evidence of availability. Conflicting pins are displayed together.
Use the package's dependency descriptors for payload availability and integrity;
the projection grants no execution or replay authority.
