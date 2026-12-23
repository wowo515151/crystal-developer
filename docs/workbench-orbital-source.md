# Workbench orbital source

The owned workbench offers an opt-in stored field view. Load the field
list, select a calculation and quantity, enter up to 32 linear indices, and
inspect explicitly. Changing the selection invalidates the live observation.
Retain saves against the selected project revision. Saved observations and
research-package text are inspected without fetching or executing source data.
Imported JSON cannot authorize a save.

The owned build includes the selected reviewed Materials Cloud Al density
field and the pinned baseline manifest. Other fields may be listed by the
manifest but remain unavailable when their files are absent. The owned
workbench server serves the pinned Al field only. A separately reviewed private
host would be needed for approved archived baseline files. Such a host would serve
`/orbital-source-assets/library.json` from
`electronic-pipeline/fixtures/baseline-728871/library.json` and each approved
archived CUBE at `/orbital-source-assets/` followed by its exact manifest
`file` path. Serve gzip files as opaque bytes without HTTP content encoding.
Do not expose directory listings or allow arbitrary paths. NiO remains held.
The host verifies
the pinned manifest and compressed and decoded hashes. Missing files remain
unavailable. Review the upstream geometry rights before provisioning; the
repository license declaration alone does not establish those rights.

The browser records the emitted workbench build identity and reports browser
binary identity unavailable. Stored values are Float32 parser samples with
angstrom coordinates. Source phase, normalization, atom mapping and physical
accuracy remain unqualified. No wavefunction or coefficients are reconstructed.

The hosted qualification serves only the pinned existing manifest and two
water fields on a private loopback host. It exercises the actual workbench
view, browser-owned issuance and IndexedDB. It uses focused DOM keyboard
events and does not qualify public deployment, strict typing or physical data.

Hosted run 50709039344 at c9d9f8a61bc85a6658b308d7a7313efde8c2f838
passed the bounded browser workflow, including durable IndexedDB reopen,
stale-selection and stale-revision rejection, forged-result rejection and inert
package inspection with zero source fetches. The browser records the relevant
emitted operator/inspection closure and separately binds the full build
identity. Browser binary identity remains unavailable. Earlier runs
50707963090 and 50708454148 failed during export. The latter identified a
property-count limit in the package codec; the correction retained that limit.
The result covers the private pinned water fixture and focused DOM keyboard
events, without establishing scientific validity or public deployment.
