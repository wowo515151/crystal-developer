"""First-party contract checks for the bounded pair runner. No AFLOW process."""
import importlib.util
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("aflow_pair_contract", ROOT / "model-pipeline/aflow_xtalfinder_synthetic_trial.py")
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class PairResourceContract(unittest.TestCase):
    def test_existing_caller_and_explicit_limits(self):
        with tempfile.TemporaryDirectory() as d, patch.object(module, "_capture_bounded",
                return_value={"state": "output-limit", "callAttempted": True}) as capture:
            root = Path(d)
            deadline = module.time.monotonic() + 10
            result = module._run_pair(root / "aflow", root / "a", root / "b",
                                      module.RELATIONS[0], deadline, root,
                                      per_call_seconds=3, memory_bytes=2147483648)
            self.assertEqual(result["state"], "output-limit")
            self.assertEqual(capture.call_args.args[3], 3)
            self.assertEqual(capture.call_args.kwargs["memory_bytes"], 2147483648)
            module._run_pair(root / "aflow", root / "a", root / "b",
                             module.RELATIONS[0], deadline, root)
            self.assertIsNone(capture.call_args.kwargs["memory_bytes"])
            self.assertLessEqual(capture.call_args.args[3], 10)

    def test_child_enforces_explicit_limits_and_fails_closed(self):
        self.assertIsNotNone(module.resource, "hosted POSIX resource module required")
        cap = 512 * 1024 * 1024
        child = ("import json,resource; "
                 "print(json.dumps([resource.getrlimit(resource.RLIMIT_AS),"
                 "resource.getrlimit(resource.RLIMIT_FSIZE),"
                 "resource.getrlimit(resource.RLIMIT_CORE)]))")
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            result = module._capture_bounded(
                [sys.executable, "-I", "-B", "-c", child], root,
                {"PATH": "/usr/bin:/bin", "LANG": "C"}, 10, memory_bytes=cap)
            self.assertEqual(result["state"], "exited")
            self.assertEqual(result["returnCode"], 0)
            self.assertEqual(json.loads(result["stdout"]),
                             [[cap, cap], [module.MAX_OUTPUT_BYTES, module.MAX_OUTPUT_BYTES], [0, 0]])
            with patch.object(module, "resource", None):
                unavailable = module._capture_bounded(
                    [sys.executable, "-I", "-B", "-c", child], root,
                    {"PATH": "/usr/bin:/bin"}, 10, memory_bytes=cap)
            self.assertEqual(unavailable["state"], "process-start-failed")
            self.assertFalse(unavailable["callAttempted"])

    def test_invalid_and_expired_limits_do_not_start(self):
        with patch.object(module, "_capture_bounded") as capture:
            root = Path(".")
            for seconds, memory in [(0, None), (float("nan"), None), (1, True), (1, 1)]:
                result = module._run_pair(root, root / "a", root / "b", module.RELATIONS[0],
                                          module.time.monotonic() + 10, root, seconds, memory)
                self.assertEqual(result["state"], "invalid-resource-limits")
            result = module._run_pair(root, root / "a", root / "b", module.RELATIONS[0], 0, root)
            self.assertEqual(result["state"], "trial-deadline")
            capture.assert_not_called()


if __name__ == "__main__":
    unittest.main()
