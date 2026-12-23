# NOMAD MgO public data qualification

The one-cohort plan searches the exact reduced formula MgO using the maintained
NOMAD public Entries client. It selects the first two distinct entry IDs in
lexical order from the first page of at most 20. Each selection is explicitly
reconfirmed through the SDK and bound to its upload and exact Graph response.
Zero or one result is reported as such. Each request is an anonymous read-only
POST, with a maximum of seven requests. No retry, redirect, alternate provider,
private scope or raw response publication is permitted. Any failure stops the
cohort. Only source-declared CC BY 4.0 eligible records receive a metadata and
normalized-XYZ hash receipt. Independent rights, specimen identity, physical
accuracy and execution authority remain unverified.

NOMAD documents public scope and request fields in its
[API guide](https://docs.nomad-lab.eu/develop/howto/manage/program/api.html)
and [REST reference](https://docs.nomad-lab.eu/develop/reference/api.html).
[FAIR-DI](https://fairmat-nfdi.eu/nomad-lab/services-nomad-lab/nomad-nomad-lab)
describes CC BY 4.0 public data and embargoes. The item declaration is checked
separately. The earlier OPTIMADE structures HTTP 500 remains recorded and held.
The separately established public Entries/Graph operation passed the fixed
Chain E cohort at [run 50589536027](https://github.com/wowo515151/crystal-developer/actions/runs/50589536027).
This workflow uses that maintained public operation directly. It never tries
the OPTIMADE route or compensates for a failed request.
