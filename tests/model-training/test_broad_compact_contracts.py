"""First-party pre-target interface checks with authored structures only."""
import importlib.util
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location('cd_broad_compact_contracts', ROOT / 'model-pipeline/broad-compact-study.py')
STUDY = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(STUDY)


class UnreadableTarget:
    def __bool__(self):
        raise AssertionError('target inspected before freeze')

    def __float__(self):
        raise AssertionError('target inspected before freeze')


def frame(jid, elements):
    return {'jid': jid, 'func': 'OptB88vdW', 'spg_number': '225',
            'atoms': {'lattice_mat': [[4, 0, 0], [0, 4, 0], [0, 0, 4]],
                      'elements': elements, 'coords': [[0, 0, 0], [0.25, 0.25, 0.25]],
                      'cartesian': False, 'props': []},
            'formation_energy_peratom': UnreadableTarget()}


class PreTargetContractTests(unittest.TestCase):
    def test_freeze_uses_selected_ordinals_only_when_preflight_withholds_fit(self):
        g = STUDY.G
        pins = json.loads((ROOT / 'data-pipeline/reviewed-pins.json').read_bytes())
        selected = [
            {'compositionKey': 'a' * 64, 'role': 'training', 'composition': [['Al', 1], ['Mg', 1]], 'recordOrdinals': [1]},
            {'compositionKey': 'b' * 64, 'role': 'selection', 'composition': [['Li', 1], ['Cl', 1]], 'recordOrdinals': [2]},
        ]
        axes = ('chemistry', 'source-symmetry-proxy', 'source-geometry-fingerprint', 'near-duplicate-proxy')
        prepared = {i: {'keys': {axis: axis + str(i) for axis in axes}} for i in (1, 2, 99)}
        counts = {'domainRecords': 46015, 'domainCompositions': 33729}

        class Archive:
            def open(self, entry):
                return io.BytesIO()

        with tempfile.TemporaryDirectory() as directory, \
                patch.object(g, 'structural_population', return_value=(selected, prepared, counts)), \
                patch.object(g.CORE, 'sample_compositions', return_value=(selected, {'recordBoundMet': True})):
            report = {}
            rows, summary, path, _, _, _ = STUDY.structural_stage(
                Archive(), 'synthetic', pins, STUDY.load_policy(), Path(directory), None, report)
            self.assertEqual({i for row in rows for i in row['recordOrdinals']}, {1, 2})
            self.assertFalse(summary['fitEligible'])
            self.assertTrue(path.is_file())
            self.assertEqual(report['anonymous']['actualCalls'], 0)

    def test_structural_stage_uses_survey_record_bound_before_any_read(self):
        pins = json.loads((ROOT / 'data-pipeline/reviewed-pins.json').read_bytes())
        broad = STUDY.G.BASE.load_broad_policy()

        class Archive:
            def open(self, entry):
                return io.BytesIO()

        class ReachedBoundary(Exception):
            pass

        def inspect_arguments(records, split, elements, refs, assignment, expected_count):
            self.assertEqual(expected_count, broad['source']['records'])
            self.assertEqual(expected_count, 93902)
            raise ReachedBoundary()

        with patch.object(STUDY.G, 'structural_population', side_effect=inspect_arguments):
            with self.assertRaises(ReachedBoundary):
                STUDY.structural_stage(Archive(), 'synthetic', pins, STUDY.load_policy(), None, None, {})

    def test_publisher_and_survey_contracts_feed_structural_population(self):
        g = STUDY.G
        pins = json.loads((ROOT / 'data-pipeline/reviewed-pins.json').read_bytes())
        broad = g.BASE.load_broad_policy()
        source, _, split, elements, refs, assignment = g.BASE.BASE.dependencies(broad, pins)
        g.CONTROLLER.source_identity(pins['source'])
        self.assertEqual(source['source']['articleVersion'], pins['source']['version'])
        self.assertEqual(source['source']['fileId'], pins['source']['fileId'])
        self.assertEqual(source['source']['archiveSHA256'], pins['source']['sha256'])
        self.assertEqual(source['source']['records'], broad['source']['records'])
        frames = [frame('JVASP-90001', ['Al', 'Mg']), frame('JVASP-90002', ['Li', 'Cl'])]
        groups, prepared, counts = g.structural_population(frames, split, elements, refs, assignment, len(frames))
        self.assertEqual(counts['domainRecords'], 2)
        self.assertEqual(counts['domainCompositions'], 2)
        self.assertEqual(set(prepared), {0, 1})
        for i, record in enumerate(frames):
            data, binding = g.AFLOW._poscar_and_binding(g.poscar_record(record, i))
            self.assertTrue(data)
            self.assertEqual(len(binding), 64)
        plan = STUDY.S.anonymous_plan(groups, 2)
        STUDY.S.optimistic_retained_counts(groups, plan)


if __name__ == '__main__':
    unittest.main()
