import copy
import hashlib
import importlib.util
import json
import struct
import unittest
import zlib
import zipfile
from pathlib import Path


MODULE_PATH = Path(__file__).with_name("independent-package-audit.py")
spec = importlib.util.spec_from_file_location("independent_package_audit", MODULE_PATH)
audit = importlib.util.module_from_spec(spec)
assert spec and spec.loader
spec.loader.exec_module(audit)


def sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def seal(pkg: dict) -> dict:
    result = copy.deepcopy(pkg)
    result.pop("integrity", None)
    body = audit.canonical(result).encode("utf-8")
    result["integrity"] = {"sha256": sha(body), "bytes": len(body)}
    return result


def base_package() -> dict:
    native = json.dumps({"revisions": [{"document": {"packs": [{"id": "fixture:data", "version": "v1"}]}}], "runs": []}, separators=(",", ":"))
    entries = [
        {"id": "entry:source", "kind": "source", "path": "source/source.json", "required": True, "availability": "included", "data": "synthetic source"},
        {"id": "entry:inputs", "kind": "inputs", "path": "inputs/inputs.json", "required": True, "availability": "included", "data": {"energy": 1e-7, "\ue000": "e000", "\U00010000": "supplementary"}},
        {"id": "entry:events", "kind": "events", "path": "events/events.json", "required": True, "availability": "included", "data": []},
        {"id": "entry:native-project", "kind": "evidence", "path": "evidence/native-project.json", "required": True, "availability": "included", "data": native},
        {"id": "entry:history", "kind": "evidence", "path": "evidence/history.json", "required": False, "availability": "unavailable", "sha256": None, "bytes": None, "unavailableReason": "redacted"},
    ]
    for entry in entries:
        if entry["availability"] == "included":
            text = audit.canonical(entry["data"])
            entry["bytes"] = len(text.encode("utf-8"))
            entry["sha256"] = sha(text.encode("utf-8"))
    pkg = {
        "schema": 1,
        "format": "crystal-research-package",
        "packageVersion": 1,
        "packageId": "fixture:package-audit",
        "createdAt": "2026-12-26T00:00:00.000Z",
        "producer": {"id": "synthetic-fixture", "version": "1"},
        "completeness": {"requestedState": "incomplete", "state": "incomplete", "dependencyInventory": "complete",
                         "reasons": ["DECLARED_INCOMPLETE", "DEPENDENCY_CONTENT_NOT_INCLUDED"]},
        "replayCompatibility": {"state": "requires-dependencies", "runtime": None,
                                "blockers": ["PACKAGE_CONTENT_INCOMPLETE", "DATA_DEPENDENCY_NOT_INCLUDED"]},
        "entries": entries,
        "dependencies": [{"kind": "data", "id": "fixture:data", "version": "v1", "availability": "unavailable",
                          "sha256": None, "bytes": None, "unavailableReason": "not-retained"}],
    }
    return seal(pkg)


def zip_bytes(members, method=0):
    locals_ = []
    central = []
    offset = 0
    for name, data in members:
        encoded_name = name.encode("utf-8")
        crc = zlib.crc32(data) & 0xffffffff
        local = struct.pack("<IHHHHHIIIHH", 0x04034b50, 20, 0x800, method, 0, 0x21, crc,
                            len(data), len(data), len(encoded_name), 0) + encoded_name
        locals_.append(local + data)
        central.append(struct.pack("<IHHHHHHIIIHHHHHII", 0x02014b50, 20, 20, 0x800, method, 0, 0x21,
                                   crc, len(data), len(data), len(encoded_name), 0, 0, 0, 0, 0, offset) + encoded_name)
        offset += len(local) + len(data)
    directory = b"".join(central)
    end = struct.pack("<IHHHHIIH", 0x06054b50, 0, 0, len(members), len(members), len(directory), offset, 0)
    return b"".join(locals_) + directory + end


def valid_zip(pkg):
    metadata = copy.deepcopy(pkg)
    payloads = []
    files = []
    index = 0
    for entry in metadata["entries"]:
        if entry["availability"] != "included":
            continue
        data = audit.canonical(entry["data"]).encode("utf-8")
        path = f"payloads/entry-{index:04d}.json"
        index += 1
        payloads.append({"entryId": entry["id"], "path": path, "bytes": len(data), "sha256": sha(data)})
        files.append((path, data))
        del entry["data"]
    envelope = {"schema": 1, "format": "crystal-research-package-zip", "version": 1, "package": metadata, "payloads": payloads}
    body = audit.canonical(envelope).encode("utf-8")
    envelope["integrity"] = {"sha256": sha(body), "bytes": len(body)}
    members = [("manifest.json", audit.canonical(envelope).encode("utf-8")), *files]
    return zip_bytes(members)


class IndependentPackageAuditTests(unittest.TestCase):
    def test_canonicalization_matches_json_stringify_unicode_order_and_surrogates(self):
        value = {"\ue000": 2, "\U00010000": 1}
        self.assertEqual(audit.canonical(value), '{"\U00010000":1,"\ue000":2}')
        self.assertEqual(audit.canonical(json.loads('"\\ud83d\\ude00"')), '"😀"')
        self.assertEqual(audit.canonical(json.loads('"\\ud800"')), '"\\ud800"')
        self.assertEqual(audit.canonical("line\u2028sep"), '"line\u2028sep"')

    def test_canonicalization_matches_json_stringify_number_boundaries(self):
        cases = {1e-6: "0.000001", 1e-7: "1e-7", 1e20: "100000000000000000000", 1e21: "1e+21",
                 333333333.33333329: "333333333.3333333", -0.0: "0"}
        for number, expected in cases.items():
            with self.subTest(number=number):
                self.assertEqual(audit.canonical(number), expected)

    def test_duplicate_json_keys_and_malformed_json_reject(self):
        with self.assertRaisesRegex(ValueError, "duplicate-json-key"):
            audit.read_json_bytes(b'{"a":1,"a":2}', 100)
        with self.assertRaises(json.JSONDecodeError):
            audit.read_json_bytes(b'{"a":', 100)

    def test_valid_json_and_zip_report_same_omissions_and_dependencies(self):
        pkg = base_package()
        with self.subTest(transport="json"):
            import tempfile
            with tempfile.TemporaryDirectory() as directory:
                path = Path(directory) / "package.json"
                path.write_text(json.dumps(pkg, ensure_ascii=False), encoding="utf-8")
                report = audit.audit(path)
            self.assertEqual(report["transport"], "json")
            self.assertIn("dependency-entry-closure", report["checks"])
        with self.subTest(transport="zip"):
            import tempfile
            with tempfile.TemporaryDirectory() as directory:
                path = Path(directory) / "package.zip"
                path.write_bytes(valid_zip(pkg))
                report = audit.audit(path)
            self.assertEqual(report["transport"], "zip")
            self.assertEqual(report["observations"]["dependencies"]["unavailable"][0]["reason"], "not-retained")
            self.assertEqual(report["observations"]["entries"]["omitted"][0]["reason"], "redacted")

    def test_changed_included_payload_rejects(self):
        pkg = base_package()
        pkg["entries"][0]["data"] = "changed"
        with self.assertRaisesRegex(ValueError, "included-entry"):
            audit.verify_integrity(pkg)

    def test_unknown_package_and_capability_declarations_reject(self):
        pkg = base_package()
        pkg["unexpected"] = True
        pkg = seal(pkg)
        with self.assertRaisesRegex(ValueError, "unsupported-package-fields"):
            audit.verify_integrity(pkg)
        pkg = base_package()
        pkg["formatCapability"] = "unreviewed:capability@99"
        pkg = seal(pkg)
        with self.assertRaisesRegex(ValueError, "unsupported-format-capability"):
            audit.verify_integrity(pkg)

    def test_zip_duplicate_member_traversal_and_unsupported_compression_reject(self):
        blob = zip_bytes([("manifest.json", b"{}"), ("manifest.json", b"{}")])
        with self.assertRaisesRegex(ValueError, "duplicate"):
            self.read_zip(blob)
        blob = zip_bytes([("../escape.json", b"{}")])
        with self.assertRaisesRegex(ValueError, "unsafe-or-duplicate"):
            self.read_zip(blob)
        blob = zip_bytes([("manifest.json", b"{}")], method=8)
        with self.assertRaisesRegex(ValueError, "unsupported-zip-member"):
            self.read_zip(blob)

    def test_malformed_zip_and_trailing_bytes_reject(self):
        blob = zip_bytes([("manifest.json", b"{}")])
        with self.assertRaises((ValueError, zipfile.BadZipFile)):
            self.read_zip(blob[:-5])
        with self.assertRaisesRegex(ValueError, "unsupported-zip-ending"):
            self.read_zip(blob + b"\x00")

    def test_unlisted_native_reference_is_reported_without_claiming_closure(self):
        pkg = base_package()
        pkg["dependencies"] = []
        pkg = seal(pkg)
        audit.verify_integrity(pkg)
        result = audit.findings(pkg)
        self.assertEqual(result["dependencies"]["nativeRefsNotDeclared"], [["data", "fixture:data", "v1"]])
        self.assertIn("NATIVE_DEPENDENCIES_UNDECLARED", result["claims"]["independentBlockers"])

    def test_secret_like_key_names_are_reported_without_values(self):
        pkg = base_package()
        pkg["entries"][1]["data"]["authorization"] = "synthetic-redacted-control"
        pkg = seal(pkg)
        result = audit.findings(pkg)
        self.assertEqual(len(result["redaction"]["knownSecretKeyMatches"]), 1)
        self.assertNotIn("synthetic-redacted-control", json.dumps(result))

    @staticmethod
    def read_zip(blob):
        import tempfile
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "package.zip"
            path.write_bytes(blob)
            return audit.safe_zip(path)


if __name__ == "__main__":
    unittest.main()
