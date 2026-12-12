#!/usr/bin/env python3
"""Own synthetic parser/redaction checks; no package or network access."""
from __future__ import annotations

import importlib.util
import base64
import errno
import gzip
import hashlib
import io
import json
from pathlib import Path
import stat
import tempfile
import tarfile
import unittest
from types import SimpleNamespace
from unittest.mock import patch

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "ngl-static-inspection.py"
SPEC = importlib.util.spec_from_file_location("ngl_static_inspection_fixture_target", SCRIPT)
if SPEC is None or SPEC.loader is None:
    raise RuntimeError("own_fixture_target_load_failed")
TARGET = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(TARGET)


class NglStaticInspectionFixtures(unittest.TestCase):
    def test_repository_root_is_derived_from_the_actual_script_location(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary) / "repository"
            scripts = root / "scripts"
            scripts.mkdir(parents=True)
            script = scripts / "ngl-static-inspection.py"
            script.write_text("# synthetic owned path fixture\n", encoding="utf-8")
            self.assertEqual(TARGET.actual_repository_root(script), root.resolve())

    def test_workspace_must_resolve_to_actual_repository_root(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary) / "repository"
            other = Path(temporary) / "other"
            root.mkdir()
            other.mkdir()
            with self.assertRaises(TARGET.InspectionError):
                TARGET.resolve_workspace_root(str(other), root)
            self.assertFalse((other / ".runtime").exists())

    def test_output_parent_reparse_target_is_rejected_without_writing_outside(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary) / "repository"
            outside = Path(temporary) / "outside"
            root.mkdir()
            outside.mkdir()
            runtime = root / ".runtime"
            try:
                runtime.symlink_to(outside, target_is_directory=True)
            except OSError as exc:
                if getattr(exc, "winerror", None) != 1314 and exc.errno not in (errno.EPERM, errno.EACCES):
                    raise
                # On Windows without symlink privilege, emulate only lstat's reparse metadata.
                fake_reparse = SimpleNamespace(st_mode=stat.S_IFLNK | 0o777, st_file_attributes=0x400)
                original_lstat = Path.lstat

                def lstat_with_windows_reparse(path, *args, **kwargs):
                    if path == runtime:
                        return fake_reparse
                    return original_lstat(path, *args, **kwargs)

                with self.subTest(case="simulated-Windows-reparse-metadata"):
                    with patch.object(Path, "lstat", new=lstat_with_windows_reparse):
                        with self.assertRaises(TARGET.InspectionError):
                            TARGET.prepare_output_directory(root)
            else:
                with self.subTest(case="real-filesystem-symlink"):
                    with self.assertRaises(TARGET.InspectionError):
                        TARGET.prepare_output_directory(root)
            self.assertFalse((outside / "ngl-static-inspection").exists())

    def test_output_directory_is_created_inside_resolved_root(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary) / "repository"
            root.mkdir()
            resolved = TARGET.resolve_workspace_root(str(root), root)
            output = TARGET.prepare_output_directory(resolved)
            self.assertEqual(output, root.resolve() / ".runtime" / "ngl-static-inspection")
            self.assertEqual(output.parent, root.resolve() / ".runtime")

    def test_archive_sri_mismatch_stops_before_gzip_expansion(self):
        raw = b"own synthetic bytes, not a package"
        wrong_sri = "sha512-" + base64.b64encode(hashlib.sha512(b"different bytes").digest()).decode("ascii")
        with patch.object(TARGET, "bounded_gzip_expand") as expand:
            with self.assertRaises(TARGET.InspectionError):
                TARGET.inspect_package_bytes(raw, expected_sri=wrong_sri)
            expand.assert_not_called()

    def test_pinned_ngl_metadata_fields(self):
        self.assertEqual(TARGET.PACKAGE_NAME, "ngl")
        self.assertEqual(TARGET.PACKAGE_VERSION, "2.5.0")
        self.assertEqual(TARGET.EXPECTED_FILE_COUNT, 310)
        self.assertEqual(TARGET.EXPECTED_UNPACKED_BYTES, 22994154)
        self.assertEqual(TARGET.ENTRY_PATHS, ("dist/ngl.esm.js",))
        self.assertEqual(TARGET.PINNED_FILE_INTEGRITY["LICENSE"],
                         "sha256-cog3dJkLxGh9QQqvrHZ8rOqKPreP4sDH9n2Tf3fbet0=")
        self.assertEqual(TARGET.PINNED_FILE_INTEGRITY["dist/ngl.esm.js"],
                         "sha256-EEqL7BdHeJr/H8gqoG32qdJi0ZUXAPbLPJkppA8+8MY=")

    def test_public_alias_tokens_are_bounded_facts(self):
        facts = TARGET.exported_names("const local=1;export{local as Superposition,align as superpose};")
        self.assertIs(facts["superpositionIdentifierObserved"], True)
        self.assertIs(facts["superposeIdentifierObserved"], True)
        self.assertIn("Superposition", facts["exportNames"])
        self.assertFalse(facts["exportParseComplete"])
        self.assertFalse(facts["sourceBodyIncluded"])

    def test_export_declaration_match_uses_nonzero_source_offset(self):
        facts = TARGET.exported_names("const prefix=1;export class Superposition{}")
        self.assertIs(facts["superpositionIdentifierObserved"], True)
        self.assertIn("Superposition", facts["exportNames"])

    def test_strings_comments_and_regex_do_not_supply_public_exports(self):
        source = r'''const text="export{Superposition}"; /* export{superpose} */ const pattern=/export\{Superposition\}/;'''
        facts = TARGET.exported_names(source)
        self.assertEqual(facts["exportTokenCountObserved"], 0)
        self.assertIsNone(facts["superpositionIdentifierObserved"])
        self.assertIsNone(facts["superposeIdentifierObserved"])

    def test_malformed_or_missing_export_is_unknown(self):
        malformed = TARGET.exported_names("export{local as }")
        absent = TARGET.exported_names("const value=1;")
        self.assertEqual(malformed["scanState"], "partial-or-not-found-unknown")
        self.assertIsNone(malformed["superpositionIdentifierObserved"])
        self.assertIsNone(absent["superpositionIdentifierObserved"])
        self.assertIsNone(absent["superposeIdentifierObserved"])

    def test_cap_keeps_target_observation_and_reports_truncation(self):
        names = [f"item{i}" for i in range(TARGET.MAX_EXPORT_NAMES + 1)] + ["Superposition"]
        facts = TARGET.exported_names("export{" + ",".join(names) + "};")
        self.assertTrue(facts["exportNamesTruncated"])
        self.assertTrue(facts["superpositionIdentifierObserved"])
        self.assertLessEqual(len(facts["exportNames"]), TARGET.MAX_EXPORT_NAMES)

    def test_overlong_export_identifier_is_only_a_length_hash_descriptor(self):
        token = "LongIdentifier" + "X" * TARGET.MAX_EXPORT_IDENTIFIER_BYTES
        facts = TARGET.exported_names("export{local as " + token + "};")
        encoded = json.dumps(facts, sort_keys=True)
        self.assertNotIn(token, encoded)
        self.assertEqual(facts["oversizedExportNameCountObserved"], 1)
        self.assertEqual(facts["oversizedExportNameSamples"][0]["utf8Bytes"], len(token))
        self.assertEqual(facts["oversizedExportNameSamples"][0]["sha256"], hashlib.sha256(token.encode()).hexdigest())
        self.assertEqual(facts["exportNames"], [])

    def test_license_metadata_never_returns_input_body(self):
        sentinel = "UNIQUE_SYNTHETIC_LICENSE_BODY_SENTINEL"
        record = TARGET.legal_metadata("LICENSE", ("Copyright 2026 " + sentinel + "\nSPDX-License-Identifier: MIT\n").encode())
        encoded = json.dumps(record, sort_keys=True)
        self.assertFalse(record["fullTextIncluded"])
        self.assertNotIn(sentinel, encoded)
        self.assertIn("MIT", record["spdxIdentifiersObserved"])

    def test_untrusted_manifest_strings_are_redacted_or_omitted(self):
        sentinel = "UNIQUE_SYNTHETIC_MANIFEST_BODY_SENTINEL"
        manifest = {
            "name": "ngl", "version": "2.5.0", "license": sentinel,
            "main": "data:" + sentinel, "module": "./dist/ngl.esm.js",
            "exports": {"./*" + sentinel: "data:" + sentinel},
            "dependencies": {"three": "^0.158.0", "x" + sentinel: "text" + sentinel},
            "scripts": {"preinstall": sentinel},
        }
        projection = TARGET.package_projection(manifest)
        encoded = json.dumps(projection, sort_keys=True)
        self.assertNotIn(sentinel, encoded)
        self.assertNotIn("scripts", encoded)
        self.assertEqual(projection["name"], "ngl")
        self.assertEqual(projection["version"], "2.5.0")
        self.assertFalse(projection["metadataProjectionComplete"])

    def test_synthetic_archive_report_contains_facts_not_bodies(self):
        package_json = json.dumps({"name": "ngl", "version": "2.5.0", "license": "MIT",
                                   "module": "./dist/ngl.esm.js", "dependencies": {}},
                                  separators=(",", ":")).encode()
        license_body = b"Copyright 2026 SYNTHETIC_LICENSE_SENTINEL\nSPDX-License-Identifier: MIT\n"
        module_body = b'const x="SYNTHETIC_MODULE_SENTINEL";export{x as Superposition};'
        files = {"package.json": package_json, "LICENSE": license_body, "dist/ngl.esm.js": module_body}
        tar_buffer = io.BytesIO()
        with tarfile.open(fileobj=tar_buffer, mode="w:") as archive:
            for path, data in files.items():
                info = tarfile.TarInfo("package/" + path)
                info.size = len(data)
                archive.addfile(info, io.BytesIO(data))
        raw = gzip.compress(tar_buffer.getvalue(), mtime=0)
        sri = "sha512-" + base64.b64encode(hashlib.sha512(raw).digest()).decode("ascii")
        per_file = {path: TARGET.sha256_sri(data) for path, data in files.items() if path != "package.json"}
        report = TARGET.inspect_package_bytes(raw, expected_sri=sri, expected_file_count=len(files),
                                              expected_unpacked_bytes=sum(map(len, files.values())),
                                              selected_entries=("dist/ngl.esm.js",), pinned_integrity=per_file)
        encoded = json.dumps(report, sort_keys=True)
        self.assertNotIn("SYNTHETIC_LICENSE_SENTINEL", encoded)
        self.assertNotIn("SYNTHETIC_MODULE_SENTINEL", encoded)
        self.assertTrue(report["selectedEntryAnalysis"]["exportFacts"]["superpositionIdentifierObserved"])
        self.assertEqual(report["selectedEntryAnalysis"]["entryPath"], "dist/ngl.esm.js")
        self.assertFalse(report["selectedEntryAnalysis"]["externalDependencyClosureComplete"])
        self.assertTrue(report["selectedEntryAnalysis"]["manifestEntryBinding"]["moduleFieldMatchesSelectedEntry"])
        self.assertFalse(report["limits"]["sourceBodiesIncluded"])
        self.assertFalse(report["runtimeQualified"])
        self.assertFalse(report["solverQualified"])
        self.assertFalse(report["routeAdmitted"])


if __name__ == "__main__":
    unittest.main()
