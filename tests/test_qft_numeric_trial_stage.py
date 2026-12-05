import importlib.util
import os
from pathlib import Path
import unittest
from unittest.mock import patch


SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "qft-numeric-trial-stage.py"
SPEC = importlib.util.spec_from_file_location("qft_numeric_trial_stage", SCRIPT)
STAGER = importlib.util.module_from_spec(SPEC)
assert SPEC and SPEC.loader
SPEC.loader.exec_module(STAGER)


class QftStageMetadataTests(unittest.TestCase):
    def test_worker_order_is_filtered_to_explicit_core_pins(self):
        source = "importScripts('./i18n.js', './basis.js', './engine.js', './finder.js', './scf.js', './engine.js');"
        result = STAGER.ordered_core_imports(source, set(STAGER.CORE_ALLOWLIST))
        self.assertEqual(result, ["js/basis.js", "js/engine.js", "js/scf.js"])

    def test_unpinned_or_traversal_imports_are_not_staged(self):
        source = "importScripts('../engine.js', 'languages.js', 'custom.js');"
        with self.assertRaisesRegex(RuntimeError, "did not include"):
            STAGER.ordered_core_imports(source, set(STAGER.CORE_ALLOWLIST))

    def test_worker_bootstrap_initializes_app_and_calls_importscripts(self):
        block = STAGER.render_worker_imports(["js/basis.js", "js/engine.js"])
        self.assertTrue(block.startswith("self.App = self.App || {};\nimportScripts("))
        self.assertIn('"./qft/basis.js"', block)
        self.assertIn('"./qft/engine.js"', block)
        with self.assertRaisesRegex(RuntimeError, "explicit core allowlist"):
            STAGER.render_worker_imports(["js/worker.js"])

    def test_numeric_workflow_uses_its_own_hosted_identity_gate(self):
        expected = {
            "GITHUB_ACTIONS": "true", "RUNNER_ENVIRONMENT": "github-hosted", "RUNNER_OS": "Linux",
            "HOSTED_EXECUTION_AUTHORIZED": "true", "GITHUB_REPOSITORY": "wowo515151/crystal-developer",
            "GITHUB_REF": "refs/heads/main", "GITHUB_EVENT_NAME": "workflow_dispatch",
            "GITHUB_WORKFLOW_REF": "wowo515151/crystal-developer/.github/workflows/qft-numeric-trial.yml@refs/heads/main",
            "GITHUB_SHA": "a" * 40, "EXPECTED_SOURCE_COMMIT": "a" * 40,
        }
        with patch.dict(os.environ, expected, clear=True):
            STAGER.hosted_gate()
        expected["GITHUB_WORKFLOW_REF"] = "wowo515151/crystal-developer/.github/workflows/qft-inert-api-inspection.yml@refs/heads/main"
        with patch.dict(os.environ, expected, clear=True), self.assertRaisesRegex(RuntimeError, "hosted gate rejected"):
            STAGER.hosted_gate()


if __name__ == "__main__":
    unittest.main()
