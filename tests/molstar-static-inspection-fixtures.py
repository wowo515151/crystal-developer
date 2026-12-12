"""Synthetic-own-byte fixtures for the proposed Mol* static package inspector."""
from __future__ import annotations

import base64
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import tarfile
import unittest
from unittest.mock import patch

SOURCE_ROOT = Path(__file__).resolve().parents[1]
SOURCE_SCRIPT = SOURCE_ROOT / "scripts" / "molstar-static-inspection.py"
SCRIPT = SOURCE_SCRIPT if SOURCE_SCRIPT.is_file() else Path(__file__).with_name("proposed-molstar-static-inspection.py")
SPEC = importlib.util.spec_from_file_location("molstar_static_inspection_fixtures", SCRIPT)
assert SPEC and SPEC.loader
INSPECTOR = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(INSPECTOR)


def make_tar(rows):
    output = io.BytesIO()
    with tarfile.open(fileobj=output, mode="w:gz") as archive:
        for row in rows:
            name, data, kind = row[:3]
            info = tarfile.TarInfo(name)
            info.mtime = 0
            if kind == "file":
                info.size = len(data)
                archive.addfile(info, io.BytesIO(data))
            elif kind == "symlink":
                info.type = tarfile.SYMTYPE
                info.linkname = row[3]
                archive.addfile(info)
            elif kind == "hardlink":
                info.type = tarfile.LNKTYPE
                info.linkname = row[3]
                archive.addfile(info)
    return output.getvalue()


def minimal_manifest():
    return json.dumps({
        "name": "molstar", "version": "5.13.0", "license": "MIT",
        "dependencies": {"external-lib": "^1.0.0"},
        "peerDependencies": {"react": ">=16.14.0"},
    }, separators=(",", ":")).encode("utf-8")


def build_tiny_package(module_bytes: bytes, license_bytes: bytes = b"MIT License\n"):
    manifest = minimal_manifest()
    rows = [
        ("package/package.json", manifest, "file"),
        ("package/lib/entry.js", module_bytes, "file"),
        ("package/LICENSE", license_bytes, "file"),
    ]
    raw = make_tar(rows)
    expected_integrity = {
        "package.json": INSPECTOR.sha256_sri(manifest),
        "lib/entry.js": INSPECTOR.sha256_sri(module_bytes),
        "LICENSE": INSPECTOR.sha256_sri(license_bytes),
    }
    return raw, len(rows), sum(len(row[1]) for row in rows), expected_integrity


def inspect_tiny(raw, file_count, unpacked, integrity, entry=("lib/entry.js",)):
    sri = "sha512-" + base64.b64encode(hashlib.sha512(raw).digest()).decode("ascii")
    return INSPECTOR.inspect_package_bytes(
        raw,
        expected_sri=sri,
        expected_file_count=file_count,
        expected_unpacked_bytes=unpacked,
        selected_entries=entry,
        pinned_integrity=integrity,
    )


class MolstarStaticInspectionFixtures(unittest.TestCase):
    def test_archive_sri_mismatch_precedes_decompression(self):
        with patch.object(INSPECTOR, "bounded_gzip_expand") as expand:
            with self.assertRaises(INSPECTOR.InspectionError) as raised:
                INSPECTOR.inspect_package_bytes(b"synthetic bytes", expected_sri="sha512-" + base64.b64encode(bytes(64)).decode("ascii"))
            self.assertEqual(raised.exception.code, "npm_archive_sri_mismatch")
            expand.assert_not_called()

    def test_tar_traversal_is_rejected(self):
        raw = make_tar([("package/../escape", b"x", "file")])
        with self.assertRaises(INSPECTOR.InspectionError) as raised:
            inspect_tiny(raw, 1, 1, {})
        self.assertEqual(raised.exception.code, "archive_path_rejected")

    def test_symlink_and_hardlink_members_are_rejected(self):
        for kind in ("symlink", "hardlink"):
            raw = make_tar([("package/link", b"", kind, "package/target")])
            with self.assertRaises(INSPECTOR.InspectionError) as raised:
                inspect_tiny(raw, 1, 0, {})
            self.assertEqual(raised.exception.code, "archive_special_member_rejected")

    def test_duplicate_paths_are_rejected(self):
        raw = make_tar([("package/dup", b"a", "file"), ("package/dup", b"b", "file")])
        with self.assertRaises(INSPECTOR.InspectionError) as raised:
            inspect_tiny(raw, 2, 2, {})
        self.assertEqual(raised.exception.code, "archive_duplicate_path")

    def test_archive_member_count_cap_is_enforced(self):
        raw = make_tar([("package/a", b"a", "file"), ("package/b", b"b", "file")])
        expanded = INSPECTOR.bounded_gzip_expand(raw)
        with self.assertRaises(INSPECTOR.InspectionError) as raised:
            INSPECTOR.index_tar_members(expanded, expected_files=2, expected_unpacked_bytes=2,
                                        member_count_cap=1)
        self.assertEqual(raised.exception.code, "archive_member_count_limit")

    def test_expanded_stream_cap_is_enforced(self):
        raw = make_tar([("package/large", b"A" * 2048, "file")])
        with self.assertRaises(INSPECTOR.InspectionError) as raised:
            INSPECTOR.bounded_gzip_expand(raw, maximum=128)
        self.assertEqual(raised.exception.code, "expanded_tar_size_limit")

    def test_member_size_cap_is_enforced(self):
        raw = make_tar([("package/large", b"A" * 32, "file")])
        expanded = INSPECTOR.bounded_gzip_expand(raw)
        with self.assertRaises(INSPECTOR.InspectionError) as raised:
            INSPECTOR.index_tar_members(expanded, expected_files=1, expected_unpacked_bytes=32,
                                        member_size_cap=8)
        self.assertEqual(raised.exception.code, "archive_member_size_limit")

    def test_relative_closure_and_external_import_are_separated(self):
        helper = b"export const helperValue = 7;\n"
        entry = b"import { helperValue } from './helper.js';\nimport thing from 'external-lib';\nexport const value = helperValue + thing;\n"
        manifest = json.loads(minimal_manifest().decode("utf-8"))
        rows = [
            ("package/package.json", minimal_manifest(), "file"),
            ("package/lib/entry.js", entry, "file"),
            ("package/lib/helper.js", helper, "file"),
        ]
        raw = make_tar(rows)
        integrity = {"package.json": INSPECTOR.sha256_sri(rows[0][1]),
                     "lib/entry.js": INSPECTOR.sha256_sri(entry)}
        report = inspect_tiny(raw, len(rows), sum(len(row[1]) for row in rows), integrity)
        graph = report["importClosure"]
        self.assertTrue(graph["internalTraversalNoReportedUnresolvedEdges"])
        self.assertEqual(graph["moduleCount"], 2)
        self.assertEqual(graph["internalEdges"][0]["to"], "lib/helper.js")
        self.assertEqual(graph["externalImportsUnresolved"][0]["packageName"], "external-lib")
        self.assertFalse(graph["externalImportsUnresolved"][0]["fetched"])

    def test_nonliteral_dynamic_import_is_explicitly_unresolved(self):
        imports, unresolved = INSPECTOR.source_imports("const x = await import(moduleName);\n")
        self.assertEqual(imports, [])
        self.assertIn("nonliteral-dynamic-import", [row["reason"] for row in unresolved])

    def test_unparsed_static_import_is_explicitly_unresolved(self):
        imports, unresolved = INSPECTOR.source_imports("import { helper } from\n")
        self.assertEqual(imports, [])
        self.assertIn("unparsed-static-import-syntax", [row["reason"] for row in unresolved])

    def test_json_output_contains_metadata_but_no_module_or_license_body(self):
        module = b"export function align(){ return 'UNIQUE_CODE_SENTINEL'; }\n"
        license_text = b"The MIT License\nUNIQUE_LICENSE_SENTINEL\n"
        raw, count, unpacked, integrity = build_tiny_package(module, license_text)
        report = inspect_tiny(raw, count, unpacked, integrity)
        encoded = json.dumps(report, sort_keys=True)
        self.assertEqual(report["package"]["sriMatches"], True)
        self.assertEqual(report["packageManifest"]["projection"]["license"]["licenseId"], "MIT")
        self.assertFalse(report["limits"]["sourceBodiesIncluded"])
        self.assertFalse(report["limits"]["documentBodiesIncluded"])
        self.assertNotIn("UNIQUE_CODE_SENTINEL", encoded)
        self.assertNotIn("UNIQUE_LICENSE_SENTINEL", encoded)
        self.assertNotIn("export function align", encoded)

    def test_manifest_untrusted_values_are_redacted(self):
        selected = "./lib/mol-math/linear-algebra/3d/tm-align"
        manifest = {
            "name": "molstar", "version": "5.13.0",
            "license": {"type": "MIT", "text": "MANIFEST_LICENSE_SENTINEL"},
            "main": "MAIN_PATH_SENTINEL", "module": {"path": "MODULE_PATH_SENTINEL"},
            "types": "../TYPE_PATH_SENTINEL",
            "dependencies": {"rxjs": "^7.8.2", "INVALID_DEP_SENTINEL": "^1.0.0 DEP_RANGE_SENTINEL"},
            "peerDependencies": {"react": ">=16.14.0", "gl": ">=6 <9",
                                 "PEER_KEY_SENTINEL": "PEER_RANGE_SENTINEL"},
            "exports": {selected: {"import": "./lib/valid-entry.js", "default": "EXPORT_TARGET_SENTINEL",
                                   "UNRECOGNIZED_CONDITION_SENTINEL": "./lib/other.js"}},
        }
        projection = INSPECTOR.package_projection(manifest)
        encoded = json.dumps(projection, sort_keys=True)
        for sentinel in ("MANIFEST_LICENSE_SENTINEL", "MAIN_PATH_SENTINEL", "MODULE_PATH_SENTINEL",
                         "TYPE_PATH_SENTINEL", "INVALID_DEP_SENTINEL", "DEP_RANGE_SENTINEL",
                         "PEER_KEY_SENTINEL", "PEER_RANGE_SENTINEL", "EXPORT_TARGET_SENTINEL",
                         "UNRECOGNIZED_CONDITION_SENTINEL"):
            self.assertNotIn(sentinel, encoded)
        self.assertEqual(projection["name"], "molstar")
        self.assertEqual(projection["version"], "5.13.0")
        self.assertEqual(projection["dependencies"]["entries"]["rxjs"]["range"], "^7.8.2")
        self.assertEqual(projection["peerDependencies"]["entries"]["react"]["range"], ">=16.14.0")
        self.assertEqual(projection["peerDependencies"]["entries"]["gl"]["range"], ">=6 <9")
        self.assertFalse(projection["metadataProjectionComplete"])

    def test_import_report_redacts_noncanonical_source_specifiers(self):
        module = (b"import safe from 'external-lib';\n"
                  b"import secret from 'external/SOURCE_BODY_SENTINEL';\n"
                  b"export const result = safe + secret;\n")
        raw, count, unpacked, integrity = build_tiny_package(module)
        report = inspect_tiny(raw, count, unpacked, integrity)
        encoded = json.dumps(report, sort_keys=True)
        self.assertNotIn("SOURCE_BODY_SENTINEL", encoded)
        self.assertIn('"specifier": "external-lib"', encoded)
        self.assertTrue(any(row.get("reason") == "unsupported-import-specifier"
                            for row in report["importClosure"]["unresolvedEdges"]))


if __name__ == "__main__":
    unittest.main()
