# Current React interface check

The manually dispatched **Current React workbench interface** workflow builds the real React entry twice with the existing R0 and R1 fixture configuration. It checks strict DOM and Worker types, then uses the runner's stock Chrome with the actual editors, study Worker, linked result views, stop/recovery, and R1 IndexedDB save/open. It serves only the built files on loopback and blocks external browser requests.

The workflow verifies the exact source commit, pinned lock and runner, uses the hosted pinned Node/npm with installation scripts disabled, and checks the generated contracts before building. It does not provision a browser, transfer project files, collect screenshots or upload logs or build outputs. Its hosted candidate identity is not a published release identity. Browser interaction does not establish physical-device performance, scientific accuracy, deployment readiness or full CD-079 acceptance.
