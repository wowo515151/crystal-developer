"""Proposed V3 stdlib-only synthetic-fixture tests; do not run before root review."""
from __future__ import annotations

import hashlib
import importlib.util
import io
import json
from pathlib import Path
import stat
import tarfile
import time
import unittest
from unittest.mock import patch
import zipfile

SOURCE_ROOT = Path(__file__).resolve().parents[1]
SOURCE_SCRIPT = SOURCE_ROOT / "scripts" / "jsmol-inspect-tarball.py"
SCRIPT = SOURCE_SCRIPT if SOURCE_SCRIPT.is_file() else Path(__file__).with_name("proposed-jsmol-inspect-tarball.py")
SPEC = importlib.util.spec_from_file_location("jsmol_inspector_v3_fixture", SCRIPT)
assert SPEC and SPEC.loader
INSPECTOR = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(INSPECTOR)
SOURCE_COMMIT = "a" * 40


def make_tar(entries):
    result = io.BytesIO()
    with tarfile.open(fileobj=result, mode="w:gz") as archive:
        for name, data, member_type, linkname in entries:
            info = tarfile.TarInfo(name)
            info.mtime = 0
            if member_type == "symlink":
                info.type = tarfile.SYMTYPE
                info.linkname = linkname
                archive.addfile(info)
            else:
                info.size = len(data)
                archive.addfile(info, io.BytesIO(data))
    return result.getvalue()


def make_zip(entries):
    result = io.BytesIO()
    with zipfile.ZipFile(result, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        for name, data in entries:
            archive.writestr(name, data)
    return result.getvalue()


def inspect_fixture(raw):
    with patch.object(INSPECTOR, "PUBLISHED_TARBALL_SHA256", hashlib.sha256(raw).hexdigest()):
        return INSPECTOR.inspect_tarball_bytes(raw, INSPECTOR.TARBALL_URL, SOURCE_COMMIT,
                                               time.monotonic() + 60)


class InspectorFixtures(unittest.TestCase):
    def test_digest_is_recomputed_before_decompression(self):
        raw = b"not-an-archive"
        with patch.object(INSPECTOR, "PUBLISHED_TARBALL_SHA256", "0" * 64), \
             patch.object(INSPECTOR, "bounded_gzip_to_temporary") as decompress:
            with self.assertRaises(INSPECTOR.InspectionError) as raised:
                INSPECTOR.inspect_tarball_bytes(raw, INSPECTOR.TARBALL_URL, SOURCE_COMMIT,
                                                time.monotonic() + 30)
            self.assertEqual(raised.exception.code, "TARBALL_SHA256_MISMATCH")
            decompress.assert_not_called()

    def test_tar_traversal_is_rejected(self):
        raw = make_tar([("../escape", b"x", "file", "")])
        with self.assertRaises(INSPECTOR.InspectionError) as raised:
            inspect_fixture(raw)
        self.assertEqual(raised.exception.code, "UNSAFE_PATH")

    def test_tar_link_is_rejected(self):
        raw = make_tar([("root/link", b"", "symlink", "../target")])
        with self.assertRaises(INSPECTOR.InspectionError) as raised:
            inspect_fixture(raw)
        self.assertEqual(raised.exception.code, "TAR_NONREGULAR_MEMBER")

    def test_duplicate_tar_names_are_rejected(self):
        raw = make_tar([("root/LICENSE.txt", b"MIT License", "file", ""),
                        ("root/LICENSE.txt", b"second", "file", "")])
        with self.assertRaises(INSPECTOR.InspectionError) as raised:
            inspect_fixture(raw)
        self.assertEqual(raised.exception.code, "TAR_DUPLICATE_PATH")

    def test_expansion_cap_stops_before_tar_parser(self):
        raw = make_tar([("root/LICENSE.txt", b"A" * 8192, "file", "")])
        with patch.object(INSPECTOR, "MAX_EXPANDED_TAR_BYTES", 1024), \
             patch.object(INSPECTOR, "parse_tar_stream") as parse:
            with patch.object(INSPECTOR, "PUBLISHED_TARBALL_SHA256", hashlib.sha256(raw).hexdigest()):
                with self.assertRaises(INSPECTOR.InspectionError) as raised:
                    INSPECTOR.inspect_tarball_bytes(raw, INSPECTOR.TARBALL_URL, SOURCE_COMMIT,
                                                    time.monotonic() + 30)
            self.assertEqual(raised.exception.code, "EXPANDED_TAR_LIMIT")
            parse.assert_not_called()

    def test_inner_zip_traversal_and_symlink_are_rejected(self):
        bad_path = make_zip([("../escape", b"x")])
        with self.assertRaises(INSPECTOR.InspectionError) as raised:
            INSPECTOR.collect_metadata_from_zip(bad_path, "b" * 64, time.monotonic() + 30)
        self.assertEqual(raised.exception.code, "UNSAFE_PATH")

        link_zip = io.BytesIO()
        with zipfile.ZipFile(link_zip, "w") as archive:
            link = zipfile.ZipInfo("root/link")
            link.create_system = 3
            link.external_attr = (stat.S_IFLNK | 0o777) << 16
            archive.writestr(link, "target")
        with self.assertRaises(INSPECTOR.InspectionError) as raised:
            INSPECTOR.collect_metadata_from_zip(link_zip.getvalue(), "b" * 64, time.monotonic() + 30)
        self.assertEqual(raised.exception.code, "ZIP_LINK_OR_SPECIAL_MEMBER")

    def test_inner_duplicate_names_are_rejected(self):
        duplicate = make_zip([("root/LICENSE.txt", b"MIT License"),
                              ("root/LICENSE.txt", b"second")])
        with self.assertRaises(INSPECTOR.InspectionError) as raised:
            INSPECTOR.collect_metadata_from_zip(duplicate, "b" * 64, time.monotonic() + 30)
        self.assertEqual(raised.exception.code, "ZIP_DUPLICATE_PATH")

    def test_comment_facts_stop_before_code_after_closer(self):
        sample = (b"/*\n * Copyright 2020 Example Org\n * SPDX-License-Identifier: MIT\n */ "
                  b"const LEAKED_SENTINEL = 1;\n")
        facts = INSPECTOR.legal_facts_from_comment(sample)
        rendered = repr(facts)
        self.assertIn("SPDX-License-Identifier", rendered)
        self.assertIn({"kind": "copyright-years", "years": "2020"}, facts)
        self.assertIn({"kind": "SPDX-License-Identifier", "id": "MIT"}, facts)
        self.assertNotIn("Example Org", rendered)
        self.assertNotIn("LEAKED_SENTINEL", rendered)

    def test_code_tokens_cannot_be_misreported_as_copyright_holders(self):
        sample = b"// Copyright 2020 function LEAKED_SENTINEL\n// SPDX-License-Identifier: MIT\n"
        facts = INSPECTOR.legal_facts_from_comment(sample)
        rendered = repr(facts)
        self.assertIn("SPDX-License-Identifier", rendered)
        self.assertNotIn("LEAKED_SENTINEL", rendered)

    def test_fenced_readme_is_skipped_without_returning_code(self):
        sample = b"Apache License, Version 2.0\n```js\nconst LEAKED_SENTINEL = 1\n```\n"
        facts, reason = INSPECTOR.readme_legal_facts(sample)
        self.assertEqual(facts, [])
        self.assertEqual(reason, "fenced-code")
        self.assertNotIn("LEAKED_SENTINEL", repr(facts))

    def test_code_suffixed_license_name_is_not_read(self):
        nested = make_zip([("root/LICENSE.js", b"const LEAKED_SENTINEL = 1;"),
                           ("root/README.js", b"var ALSO_LEAKED = 2;")])
        result = INSPECTOR.collect_metadata_from_zip(nested, "b" * 64, time.monotonic() + 30)
        self.assertEqual(result["licenseDocuments"], [])
        self.assertIn("unapproved-document-name-or-code-suffix",
                      repr(result["skippedDocuments"]))
        self.assertNotIn("LEAKED_SENTINEL", repr(result))
        self.assertNotIn("ALSO_LEAKED", repr(result))

    def test_document_metadata_never_serializes_legal_or_source_body(self):
        body = b"MIT License\n*/const LEAKED_SENTINEL=1;\nUNIQUE_LEGAL_BODY_SENTINEL\n"
        record, reason = INSPECTOR.document_record("LICENSE.txt", body)
        rendered = json.dumps(record, sort_keys=True)
        self.assertIsNone(reason)
        self.assertEqual(record["path"], "LICENSE.txt")
        self.assertEqual(record["bytes"], len(body))
        self.assertEqual(record["sha256"], hashlib.sha256(body).hexdigest())
        self.assertEqual(record["licenseIds"], [])
        self.assertEqual(record["status"], "unresolved")
        self.assertFalse(record["fullTextIncluded"])
        self.assertNotIn("UNIQUE_LEGAL_BODY_SENTINEL", rendered)
        self.assertNotIn("LEAKED_SENTINEL", rendered)
        self.assertNotIn("MIT License", rendered)

        prose = b"Licensed under the MIT License.\nUnique permission body text.\n"
        record, reason = INSPECTOR.document_record("NOTICE.txt", prose)
        rendered = json.dumps(record, sort_keys=True)
        self.assertIsNone(reason)
        self.assertEqual(record["licenseIds"], ["MIT"])
        self.assertIn('"kind": "license-family"', rendered)
        self.assertNotIn("Unique permission body text.", rendered)
        self.assertNotIn("Licensed under the MIT License.", rendered)

    def test_missing_inner_zip_is_typed_incomplete_not_complete(self):
        raw = make_tar([("root/LICENSE.txt", b"Permission is granted under the MIT License.\n", "file", "")])
        report = inspect_fixture(raw)
        self.assertEqual(report["status"], "outer-only-incomplete")
        self.assertEqual(report["innerContainer"]["state"], "uninspected")

    def test_nested_zip_carries_parent_hash_and_never_returns_js_body(self):
        inner = make_zip([
            ("jsmol/LICENSE.txt", b"Licensed under the MIT License.\nUNIQUE_FULL_LICENSE_SENTINEL\n"),
            ("jsmol/JSmol.min.js", b"/* Copyright 2020 Example Org */ const LEAKED_SENTINEL=1;"),
            ("jsmol/j2s/core/package.js", b"/* SPDX-License-Identifier: LGPL-2.1-or-later */ const SECRET=2;"),
        ])
        outer = make_tar([("dist/jsmol.zip", inner, "file", "")])
        report = inspect_fixture(outer)
        rendered = json.dumps(report, sort_keys=True)
        self.assertEqual(report["status"], "metadata-inspected")
        self.assertEqual(report["innerJSmolZipMetadata"]["parentTarSha256"], hashlib.sha256(outer).hexdigest())
        self.assertEqual(report["innerContainer"]["nestedZipSha256"], hashlib.sha256(inner).hexdigest())
        legal = report["innerJSmolZipMetadata"]["licenseDocuments"][0]
        self.assertEqual(legal["path"], "jsmol/LICENSE.txt")
        self.assertEqual(legal["licenseIds"], ["MIT"])
        self.assertFalse(legal["fullTextIncluded"])
        self.assertNotIn("UNIQUE_FULL_LICENSE_SENTINEL", rendered)
        self.assertNotIn("Licensed under the MIT License.", rendered)
        self.assertNotIn("LEAKED_SENTINEL", rendered)
        self.assertNotIn("SECRET=2", rendered)


if __name__ == "__main__":
    unittest.main()
