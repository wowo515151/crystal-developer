# Crystal Data Viewer

Standalone structure discovery and rendering page. Its local water fixture is an illustrative three-atom XYZ molecule with approximate coordinates; it is not empirical or calculated data.

## Runtime integration

Serve this directory as `/dataviewer/` from the static site. The manager build supplies the pinned `3dmol@3.0.0` browser bundle at `/assets/dataviewer-3dmol.js`, which exposes `$3Dmol` as a classic-script global. Browser clients and the source catalogue live beside this page in `clients/` and `sources.json`. No package installation or local dependency execution is needed for source review.

The page imports the client dispatch from `./clients/index.mjs`: `sources`, `searchDatabases(query, { sourceIds, signal })`, and `loadStructure(sourceId, id, { signal })`. Client requests are restricted to the allowlisted HTTPS providers in those modules. Search terms are sent to the selected provider(s); structure files imported from the user's machine are read in the browser and are not uploaded.

## Data handling

The viewer accepts plain-text CIF/mmCIF, SDF/MOL, PDB/ENT, and XYZ files up to 2 MiB and 25,000 declared atoms. XYZ records require a count, element symbols, and three finite coordinates. Rendered atom counts are checked again after parsing. Provider structures that exceed these limits fail visibly; the viewer does not substitute the demo record on lookup errors.

The **Export record** action writes a JSON envelope containing the displayed structure text and format, source ID and name, metadata, HTTPS source record URL when supplied, license/terms, and retrieval time when supplied. **Raw text** exports that text without the envelope. CIF, PDB and SDF files retain their downloaded text. OPTIMADE JSON is converted to normalized XYZ with Cartesian coordinates rounded to six decimal places; the source URL, supplied lattice vectors and units remain attached. Locally imported files are labeled as user-provided with unassessed terms. Source fields are rendered as text, and links are exposed only for HTTPS URLs.

OPTIMADE XYZ records preserve their supplied lattice vectors and coordinate units. The unit-cell control draws those vectors directly; CIF/PDB unit-cell metadata is rendered through 3Dmol when present. Bond display is a visual aid, not scientific evidence. Styling does not imply measured radii, validated connectivity, phase identity, or source rights.

Unsupported catalogue entries remain visible with their access requirements and limitations, but cannot be searched. The viewer collects no API credentials.

## Browser verification hook

The optional `window.__dataViewer` interface exposes bounded UI actions and read-only state for hosted browser checks: `getState()`, `search(query)`, `loadResult(index)`, `loadRecord(record)`, `selectSource(idOrNull)`, `cancelSearch()`, and `loadLocalFixture()`. State contains only status, active/search source IDs, format, atom count, and source name.
