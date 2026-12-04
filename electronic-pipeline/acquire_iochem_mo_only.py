#!/usr/bin/env python3
"""Prepare a hosted-only MO candidate from the retained ioChem source fixture.

This candidate deliberately excludes the source density CUBE because the
current bounded canonical density request returned HTTP 403. It does not make
a broad-source or density-availability claim and never contacts ioChem.
"""

from __future__ import annotations

import importlib.util
import json
from pathlib import Path
import sys
import time


ROOT = Path(__file__).resolve().parents[1]
ACQUIRE_PATH = ROOT / "electronic-pipeline" / "acquire.py"
OUTPUT_REPORT = ROOT / "electronic-evidence" / "iochem-mo-only-prototype.json"


def load_acquire():
    spec = importlib.util.spec_from_file_location("crystaldeveloper_electronic_acquire", ACQUIRE_PATH)
    if spec is None or spec.loader is None:
        raise RuntimeError("first-party acquisition helpers are unavailable")
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


def main() -> int:
    acquire = load_acquire()
    environment = acquire.authorized_environment()
    if not environment["passed"]:
        print("Refused before file access: hosted authorization guard failed.", file=sys.stderr)
        return 2

    try:
        output_bytes, calculation, payload_file, payload_gzip, payload_raw, dataset = acquire.parse_iochem_staged_gaussian_output()
        binding = {
            "repository": environment["repository"],
            "ref": environment["ref"],
            "sha": environment["sha"],
            "runId": environment["run_id"],
            "runAttempt": int(environment["run_attempt"]),
        }
        notice_path = "NOTICES.txt"
        notices = (
            "MO-only ioChem-BD staged-data candidate.\n"
            f"Item: {acquire.IOCHEM_ITEM_URL}\n"
            f"Official output link: {acquire.IOCHEM_OUTPUT_SOURCE_URL}\n"
            f"DOI: https://doi.org/{acquire.IOCHEM_DOI}\n"
            f"Collection/terms license basis: {acquire.IOCHEM_LICENSE}; no separate item-level license field was exposed.\n"
            f"Staged source bytes: {len(output_bytes)}; SHA-256 {acquire.IOCHEM_OUTPUT_SHA256}.\n"
            "Stored coefficients are evaluated without SCF, optimization, or other solver execution.\n"
            "No deposited source density is packaged by this candidate.\n"
        ).encode("utf-8")
        manifest = {
            "schema": 1,
            "binding": binding,
            "sourceRepository": binding["repository"],
            "sourceRef": binding["ref"],
            "sourceCommit": binding["sha"],
            "workflowRunId": binding["runId"],
            "workflowRunAttempt": binding["runAttempt"],
            "toolchain": {"acquisition": "Python standard library", "noSolvers": True},
            "notices": notice_path,
            "datasets": [dataset],
            "excludedDatasets": [],
        }
        manifest_bytes = (json.dumps(manifest, indent=2, ensure_ascii=False) + "\n").encode("utf-8")
        if len(manifest_bytes) > acquire.MAX_OUTPUT_MANIFEST_BYTES:
            raise acquire.AcquisitionError("MO-only candidate manifest exceeds its 1 MiB bound")
        orbital_root = ROOT / "dataviewer" / "orbitals"
        acquire.write_atomic(orbital_root / payload_file, payload_gzip)
        acquire.write_atomic(orbital_root / "library.json", manifest_bytes)
        acquire.write_atomic(orbital_root / notice_path, notices)
        report = {
            "schema": 1,
            "state": "candidate-prepared",
            "mode": "staged-iochem-MO-only-candidate",
            "startedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            "sourceBinding": binding,
            "noSolver": True,
            "source": {
                "provider": "ioChem-BD PubChemDFT",
                "itemId": acquire.IOCHEM_ITEM_ID,
                "itemUrl": acquire.IOCHEM_ITEM_URL,
                "officialOutputUrl": acquire.IOCHEM_OUTPUT_SOURCE_URL,
                "fixturePath": str(acquire.IOCHEM_OUTPUT_FIXTURE.relative_to(ROOT)).replace("\\", "/"),
                "compressedBytes": len(output_bytes),
                "compressedSHA256": acquire.IOCHEM_OUTPUT_SHA256,
                "licenseBasis": acquire.IOCHEM_LICENSE,
                "itemLicenseCaveat": "The sampled item page did not expose a separate item-level license field.",
            },
            "molecularOrbital": {
                "datasetId": dataset["id"],
                "formula": dataset["formula"],
                "atomCount": len(calculation.atoms),
                "sourceAOCount": len(calculation.ao_labels),
                "storedMOCount": len(calculation.orbitals),
                "payloadFile": payload_file,
                "payloadBytes": len(payload_gzip),
                "payloadSHA256": acquire.sha256(payload_gzip),
                "payloadTextBytes": len(payload_raw),
                "payloadTextSHA256": acquire.sha256(payload_raw),
                "geometryFrameSHA256": dataset["geometry"]["frameSHA256"],
            },
            "density": {
                "state": "deferred-not-included",
                "currentHostedObservation": {
                    "runId": "47363223037",
                    "requestPath": "/browse/bitstreams/870788fa-6055-4ecc-b24d-bee1b36e7b0e/download",
                    "requestedRange": {"start": 0, "end": 8_388_607, "total": acquire.IOCHEM_CUBE_BYTES},
                    "httpStatus": 403,
                    "bytesRead": 0,
                },
                "sourceDensityClaim": False,
            },
            "libraryManifest": {"bytes": len(manifest_bytes), "sha256": acquire.sha256(manifest_bytes), "datasetCount": 1},
            "noticeBytes": len(notices),
        }
        acquire.write_atomic(OUTPUT_REPORT, (json.dumps(report, indent=2, ensure_ascii=False) + "\n").encode("utf-8"))
        print(f"Prepared one staged-data MO-only candidate for {dataset['id']}; no source request or solver was made.")
        return 0
    except Exception as exc:  # bounded evidence for the hosted candidate only
        failure = {
            "schema": 1,
            "state": "failed",
            "mode": "staged-iochem-MO-only-candidate",
            "sourceBinding": {
                "repository": environment["repository"], "ref": environment["ref"],
                "sha": environment["sha"], "runId": environment["run_id"], "runAttempt": environment["run_attempt"],
            },
            "errorType": type(exc).__name__,
            "error": str(exc)[:500],
        }
        acquire.write_atomic(OUTPUT_REPORT, (json.dumps(failure, indent=2, ensure_ascii=False) + "\n").encode("utf-8"))
        print(f"MO-only candidate failed: {type(exc).__name__}: {str(exc)[:200]}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
