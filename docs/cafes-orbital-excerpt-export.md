# CAFES orbital excerpt export lifecycle

`createCafesOrbitalExcerpt` and `encodeCafesOrbitalExcerptZip` accept an
optional `AbortSignal` and `isSelectionCurrent` callback. The caller owns the
selection token and should invalidate it when the visible selection changes.
The exporter snapshots the requested identifiers before its first await,
checks cancellation and selection after source I/O, and checks again before
returning sealed JSON or ZIP bytes. A stale or cancelled operation rejects and
does not return an artifact. Package inspection binds its declared sample,
source-record digest, retained source identities, and selected rows to the
exact retained CAFES source record. Historical packages remain inspectable only
against their declared exact source identity.
