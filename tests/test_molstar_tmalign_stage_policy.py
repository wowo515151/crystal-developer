"""Pure pin and hosted identity policy tests; no network or package execution."""
from __future__ import annotations

import importlib.util
import os
from pathlib import Path
import unittest

SCRIPT = Path(__file__).resolve().parents[1] / 'scripts' / 'stage-molstar-tmalign-runtime.py'
SPEC = importlib.util.spec_from_file_location('molstar_tmalign_stage_policy', SCRIPT)
MODULE = importlib.util.module_from_spec(SPEC)
assert SPEC and SPEC.loader
SPEC.loader.exec_module(MODULE)


class StagePolicyTests(unittest.TestCase):
    def test_delivered_lf_pin_file_has_exact_reviewed_subset(self) -> None:
        manifest, raw = MODULE.load_pin_manifest(SCRIPT.parents[1])
        self.assertEqual(len(raw), 3131)
        self.assertEqual(len(manifest['modules']), 12)
        self.assertEqual(sum(row['bytes'] for row in manifest['modules']), 151043)
        self.assertEqual(manifest['license']['sha256'], 'aa42900c6ea7bfcf22d25a4c369025e01a526c66501fd9193f9a8aecee7a0753')

    def test_private_or_local_context_is_refused_before_acquisition(self) -> None:
        previous = os.environ.get('GITHUB_ACTIONS')
        os.environ['GITHUB_ACTIONS'] = 'false'
        try:
            with self.assertRaises(MODULE.StageError):
                MODULE.identity(SCRIPT.parents[1])
        finally:
            if previous is None:
                os.environ.pop('GITHUB_ACTIONS', None)
            else:
                os.environ['GITHUB_ACTIONS'] = previous


if __name__ == '__main__':
    unittest.main()
