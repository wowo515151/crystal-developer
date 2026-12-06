"""First-party synthetic boundary tests for the GANSU-Lite inert inspector."""

from __future__ import annotations

import base64
import hashlib
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
from unittest import mock

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "gansu-lite-inert-inspector.py"
spec = importlib.util.spec_from_file_location("gansu_lite_inert_inspector", SCRIPT)
assert spec and spec.loader
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class FakeResponse:
    def __init__(self, body: bytes, url: str, headers: dict[str, str] | None = None):
        self.body = body
        self.url = url
        self.headers = headers or {}
        self.offset = 0

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False

    def geturl(self):
        return self.url

    def getcode(self):
        return 200

    def read(self, amount: int) -> bytes:
        result = self.body[self.offset:self.offset + amount]
        self.offset += len(result)
        return result


class FakeOpener:
    def __init__(self, response: FakeResponse):
        self.response = response

    def open(self, request, timeout):
        return self.response


class GansuInertInspectorTests(unittest.TestCase):
    def test_exact_commit_tree_and_selected_source_identity_are_fixed(self):
        self.assertEqual(module.COMMIT, "58237bc616e9795f393b3d5272805ecef6d377ad")
        self.assertEqual(module.TREE, "9798eac61315517255e05cc1faac9a2c8c477434")
        self.assertEqual(module.FILES["src/core/scfWorker.ts"], ("321cfae9dc71236088fc4eafa959bc4509efc860", 33508))
        self.assertEqual(module.FILES["src/ui/app.ts"], ("47a798fecb2f953f2244b53ae7d792165248c0b5", 111690))
        self.assertLessEqual(len(module.FILES), 12)
        self.assertLessEqual(sum(size for _sha, size in module.FILES.values()), module.MAX_TOTAL_SOURCE_BYTES)
        self.assertNotIn("docs/assets/scfWorker-DAwE98cC.js", module.FILES)
        self.assertNotIn("docs/wasm/wasm_eri_bg.wasm", module.FILES)

    def test_host_gate_requires_manual_input_hosted_authorization_and_no_campaign_hold(self):
        env = {
            "GITHUB_ACTIONS": "true", "RUNNER_ENVIRONMENT": "github-hosted", "RUNNER_OS": "Linux",
            "HOSTED_EXECUTION_AUTHORIZED": "true", "CAMPAIGN_DEPLOYMENT_HOLD": "false",
            "INSPECT_GANSU_LITE": "true", "GITHUB_REPOSITORY": "wowo515151/crystal-developer",
            "GITHUB_REF": "refs/heads/main", "GITHUB_EVENT_NAME": "workflow_dispatch",
            "GITHUB_WORKFLOW_REF": "wowo515151/crystal-developer/.github/workflows/gansu-lite-inert-inspection.yml@refs/heads/main",
            "EXPECTED_DEFAULT_BRANCH": "main", "GITHUB_SHA": "a" * 40,
            "EXPECTED_SOURCE_COMMIT": "a" * 40, "GITHUB_RUN_ID": "123", "GITHUB_RUN_ATTEMPT": "1",
        }
        with mock.patch.object(module.subprocess, "run", return_value=mock.Mock(stdout="a" * 40 + "\n")):
            module.hosted_gate(env)
            env["CAMPAIGN_DEPLOYMENT_HOLD"] = "true"
            with self.assertRaisesRegex(RuntimeError, "campaign deployment hold"):
                module.hosted_gate(env)

    def test_unfetched_asset_tree_metadata_is_checked_without_fetching_payloads(self):
        entries = {
            path: {"type": "blob", "mode": "100644", "sha": item["blobSha"], "size": item["bytes"]}
            for path, item in module.UNFETCHED_ASSETS.items()
        }
        module.validate_unfetched_asset_identities(entries)
        path = "docs/assets/scfWorker-DAwE98cC.js"
        original = entries[path].copy()
        for key, wrong_value in (("sha", "0" * 40), ("size", original["size"] + 1), ("type", "tree"), ("mode", "100755")):
            with self.subTest(key=key):
                entries[path] = {**original, key: wrong_value}
                with self.assertRaisesRegex(module.InspectionError, "UNFETCHED_ASSET_TREE_IDENTITY_MISMATCH"):
                    module.validate_unfetched_asset_identities(entries)
        del entries[path]
        with self.assertRaisesRegex(module.InspectionError, "UNFETCHED_ASSET_TREE_IDENTITY_MISMATCH"):
            module.validate_unfetched_asset_identities(entries)

    def test_rejects_off_host_and_unallowlisted_api_paths_before_network(self):
        with self.assertRaisesRegex(module.InspectionError, "OR_PATH_REFUSED"):
            module.api_get("https://example.org/repos/Yasuaki-Ito/GANSU-Lite/git/trees/x", 1024, "test")
        with self.assertRaisesRegex(module.InspectionError, "OR_PATH_REFUSED"):
            module.api_get("https://api.github.com/repos/Yasuaki-Ito/GANSU-Lite/git/blobs/other", 1024, "test")
        with self.assertRaisesRegex(module.InspectionError, "OR_PATH_REFUSED"):
            module.api_get("https://api.github.com.evil.invalid/repos/Yasuaki-Ito/GANSU-Lite/git/trees/x", 1024, "test")

    def test_rejects_redirects_and_response_url_mismatch(self):
        handler = module.NoRedirect()
        with self.assertRaisesRegex(module.InspectionError, "REDIRECT_REFUSED"):
            handler.redirect_request(None, None, 302, "Found", {}, "https://elsewhere.invalid/")
        url = f"{module.API_ROOT}/git/commits/{module.COMMIT}"
        with mock.patch.object(module.urllib.request, "build_opener", return_value=FakeOpener(FakeResponse(b"{}", "https://elsewhere.invalid/"))):
            with self.assertRaisesRegex(module.InspectionError, "API_RESPONSE_URL_MISMATCH"):
                module.api_get(url, 1024, "test")

    def test_rejects_declared_and_actual_oversize_responses(self):
        url = f"{module.API_ROOT}/git/commits/{module.COMMIT}"
        with mock.patch.object(module.urllib.request, "build_opener", return_value=FakeOpener(FakeResponse(b"{}", url, {"Content-Length": "1000"}))):
            with self.assertRaisesRegex(module.InspectionError, "TOO_LARGE"):
                module.api_get(url, 10, "test")
        with mock.patch.object(module.urllib.request, "build_opener", return_value=FakeOpener(FakeResponse(b"x" * 11, url))):
            with self.assertRaisesRegex(module.InspectionError, "TOO_LARGE"):
                module.api_get(url, 10, "test")

    def test_verifies_sha1_blob_identity_and_rejects_corruption(self):
        payload = b"export function run(input) { return { energy: input.energy }; }"
        blob_sha = hashlib.sha1(b"blob " + str(len(payload)).encode() + b"\0" + payload).hexdigest()
        with mock.patch.dict(module.FILES, {"fixture.ts": (blob_sha, len(payload))}, clear=True):
            entry = {"type": "blob", "mode": "100644", "sha": blob_sha, "size": len(payload)}
            blob = {"sha": blob_sha, "encoding": "base64", "content": base64.b64encode(payload).decode("ascii")}
            self.assertEqual(module.verify_blob("fixture.ts", entry, blob), payload)
            with self.assertRaisesRegex(module.InspectionError, "IDENTITY_MISMATCH"):
                module.verify_blob("fixture.ts", entry, {**blob, "content": base64.b64encode(payload + b"x").decode("ascii")})

    def test_inert_extraction_returns_interface_names_but_never_source_payload(self):
        source = (
            "const worker = new Worker(new URL('./scfWorker.ts', import.meta.url));\n"
            "worker.postMessage({ type: 'run-scf', coordinates, basis: 'STO-3G' });\n"
            "self.onmessage = (event) => { const { type, charge: electronCharge, coordinates } = event.data; "
            "self.postMessage({ type, result: { energy: 'VALUE_SENTINEL', geometry: { xyz: 'VALUE_SENTINEL' } } }); };\n"
            "export async function solveH2(request) { return { energy: request.energy }; }\n"
            "throw new Error('SOURCE_BODY_SENTINEL');\n"
        ).encode("utf-8")
        result = module.inspect_text("src/core/scfWorker.ts", source)
        serialized = json.dumps(result)
        self.assertNotIn("SOURCE_BODY_SENTINEL", serialized)
        self.assertNotIn(source.decode("utf-8"), serialized)
        self.assertNotIn("VALUE_SENTINEL", serialized)
        self.assertEqual(result["workerInterface"]["workerUrlLiterals"], ["./scfWorker.ts"])
        self.assertTrue({"type", "charge", "coordinates"}.issubset(set(result["workerInterface"]["eventDataPropertyNames"])))
        self.assertTrue({"type", "result", "energy", "geometry", "xyz"}.issubset(set(result["workerInterface"]["postMessageObjectKeyNames"])))
        self.assertIn("run-scf", result["workerInterface"]["messageTypeLiterals"])
        self.assertTrue(result["workerInterface"]["scanIsHeuristic"])
        package = module.inspect_text(
            "package.json",
            b'{"name":"gansu-lite","version":"1.0.0","dependencies":{"@scope/worker-kit":"1.2.3","fast-math-core":"2.0.0"}}',
        )
        self.assertEqual(package["packageMetadata"]["dependencyNames"], ["@scope/worker-kit", "fast-math-core"])

    def test_untrusted_source_is_never_executed_and_unrecognized_fields_are_bounded(self):
        source = ("def __init__():\n    raise AssertionError('must not execute')\n" + "x" * 20000).encode("utf-8")
        result = module.inspect_text("src/core/types.ts", source)
        self.assertEqual(result["bytes"], len(source))
        self.assertNotIn("must not execute", json.dumps(result))
        self.assertLessEqual(len(json.dumps(result)), 8192)

    def test_long_untrusted_import_literal_is_not_emitted(self):
        sentinel = "UNTRUSTED_IMPORT_BODY_" + "x" * 300
        result = module.inspect_text("src/core/types.ts", f"import '{sentinel}';".encode("utf-8"))
        self.assertNotIn(sentinel, json.dumps(result))
        self.assertEqual(result["imports"], [])

    def test_report_requires_unique_runner_temp_json_path(self):
        with tempfile.TemporaryDirectory() as folder:
            with mock.patch.dict(module.os.environ, {"RUNNER_TEMP": folder}, clear=False):
                path = Path(folder) / "gansu-lite-inert-123-1.json"
                module.write_report({"state": "inspected"}, str(path))
                self.assertEqual(json.loads(path.read_text(encoding="utf-8")), {"state": "inspected"})
                with self.assertRaises(FileExistsError):
                    module.write_report({"state": "inspected"}, str(path))
                with self.assertRaisesRegex(RuntimeError, "outside"):
                    module.write_report({}, str(Path(folder) / "other.json"))

    def test_workflow_keeps_the_false_default_and_standard_hold_gate(self):
        workflow = (Path(__file__).resolve().parents[1] / ".github" / "workflows" / "gansu-lite-inert-inspection.yml").read_text(encoding="utf-8")
        self.assertIn("default: false", workflow)
        self.assertIn("vars.HOSTED_EXECUTION_AUTHORIZED == 'true'", workflow)
        self.assertIn("vars.CAMPAIGN_DEPLOYMENT_HOLD != 'true'", workflow)
        self.assertNotIn("GANSU_LITE_INERT_AUTHORIZED", workflow)
        self.assertNotIn("GITHUB_RUN_ID:", workflow)
        self.assertNotIn("GITHUB_RUN_ATTEMPT:", workflow)


if __name__ == "__main__":
    unittest.main()
