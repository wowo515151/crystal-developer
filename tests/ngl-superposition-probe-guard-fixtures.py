from __future__ import annotations
import runpy
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
STAGER = ROOT / "scripts" / "ngl-superposition-stage-probe.py"
NS = runpy.run_path(str(STAGER), run_name="ngl_superposition_stage_definitions_only")

class HostedIdentityAndFixtureGuards(unittest.TestCase):
    def environment(self):
        return {
            "GITHUB_ACTIONS": "true", "RUNNER_ENVIRONMENT": "github-hosted", "RUNNER_OS": "Linux",
            "GITHUB_REPOSITORY": "wowo515151/crystal-developer", "GITHUB_REF": "refs/heads/main",
            "GITHUB_EVENT_NAME": "workflow_dispatch", "HOSTED_EXECUTION_AUTHORIZED": "true",
            "CONFIRM_NGL_RUNTIME_PROBE": "true", "GITHUB_SHA": "a" * 40,
            "EXPECTED_SOURCE_COMMIT": "a" * 40,
            "GITHUB_WORKFLOW_REF": "wowo515151/crystal-developer/.github/workflows/ngl-superposition-runtime-probe.yml@refs/heads/main",
            "GITHUB_WORKSPACE": str(ROOT),
        }

    def test_exact_synthetic_hosted_identity_passes_gate_only(self):
        identity = NS["hosted_identity"](self.environment())
        self.assertEqual(identity["sourceCommit"], "a" * 40)
        self.assertEqual(identity["repository"], "wowo515151/crystal-developer")

    def test_false_per_run_confirmation_is_rejected_before_acquisition(self):
        env = self.environment()
        env["CONFIRM_NGL_RUNTIME_PROBE"] = "false"
        with self.assertRaises(NS["ProbeError"]):
            NS["hosted_identity"](env)

    def test_wrong_repository_is_rejected_before_acquisition(self):
        env = self.environment()
        env["GITHUB_REPOSITORY"] = "untrusted/example"
        with self.assertRaises(NS["ProbeError"]):
            NS["hosted_identity"](env)

    def test_two_pinned_analytical_inputs_are_only_read(self):
        fixture, raw = NS["load_fixture"](ROOT)
        self.assertEqual(len(raw), 22683)
        self.assertEqual([case["id"] for case in fixture["cases"]],
                         ["1crn-ca-self", "1crn-ca-rigid-z90-translation"])
        self.assertEqual([len(case["reference"]["coordinatesAngstrom"]) for case in fixture["cases"]], [46, 46])

if __name__ == "__main__":
    unittest.main()
