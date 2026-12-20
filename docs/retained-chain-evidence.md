# Retained chain evidence

Open or create an owned-workbench project. Run a Chain A or Chain F study,
then choose **Save evidence to open project**. The save binds the selected
source, inputs, definition, methods and output artifacts to the current project
revision. Chain A saves the selected successful result with its captured
cohort. Chain F saves the declared synthetic scenario. These records have no
implied connection to the workbench's selected material or phase.

After reopening the project, choose **Inspect saved evidence**. Inspection
checks the retained package and bindings without executing a chain or fetching
its source. The original producer is recorded as a claim. Inspected evidence
remains integrity-checked and untrusted. An imported view cannot save itself as
native evidence. Chain A capture identity and rights remain unverified.

The project controls can show the retained research package or export the
saved project as JSON text. Packages and individual evidence records are bounded
to 2 MiB, and the existing project limit is 8 MiB. A storage failure can leave
changes in memory. The status identifies that case and the text export can
preserve a portable copy before closing.

The [hosted browser cohort](https://github.com/wowo515151/crystal-developer/actions/runs/50557221316)
passed at `4cd06083c1805b4202e3c5265fa7f876251f6af4`. It used authored
synthetic capture data, the existing native Chain F scenario, and an injected
storage-write failure on an isolated test database. It checked explicit save,
IndexedDB reopen, inert inspection, export, rejected malformed or stale records,
and size limits. It does not qualify native replay, source authenticity,
scientific results, compiler isolation, or the full holistic scope.
