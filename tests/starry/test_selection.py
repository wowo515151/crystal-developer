"""Synthetic metadata selection tests only; no network/source acquisition."""
import copy
import importlib.util
import json
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location('cd_starry_selection', ROOT / 'starry-pipeline/select-reference.py')
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)
POLICY, PINS, ELEMENTS = MODULE.load_policy()


def dataset(names=('p1', 'p2', 'p3')):
    papers, samples, curves = [], [], []
    for sid in names:
        paper_doi = '10.1234/' + sid
        papers.append({'SID': sid, 'DOI': paper_doi})
        samples.append({'SID': sid, 'sample_id': '1', 'DOI': paper_doi, 'composition': 'Bi2Te3',
                        'sample_info': json.dumps({'Form': {'category': 'Polycrystalline bulk', 'comment': 'SECRET sample prose', 'extracted': 'SECRET article prose'}})})
        for slot, y in [('seebeck', '[-0.0002,-0.0001]'), ('conductivity', '[100000,110000]'), ('thermal', '[2,2.1]')]:
            specification = POLICY['slots'][slot]
            curves.append({'SID': sid, 'sample_id': '1', 'DOI': paper_doi, 'figure_id': sid + ':' + slot,
                           'prop_x': 'Temperature', 'unit_x': 'K', 'prop_y': specification['property'],
                           'unit_y': specification['sourceUnit'], 'x': '[300,500]', 'y': y,
                           'comments': 'SECRET curve prose'})
    return papers, samples, curves


def select(data):
    return MODULE.select_candidates(*data, POLICY, ELEMENTS)


class SelectionTests(unittest.TestCase):
    def test_three_composite_keys_and_distinct_dois_without_prose_or_arrays(self):
        result = select(dataset())
        self.assertEqual(len(result['candidates']), 3)
        self.assertEqual(len({row['DOI'] for row in result['candidates']}), 3)
        self.assertTrue(all(row['sample_id'] == '1' and row['commonTemperatureCount'] == 2 for row in result['candidates']))
        self.assertEqual(sum(len(row['curves']) for row in result['candidates']), 9)
        text = json.dumps(result)
        for forbidden in ['SECRET', 'comment', 'extracted', '100000', '[-0.0002', '"x":', '"y":']:
            self.assertNotIn(forbidden, text)
        self.assertFalse(result['admission'])
        self.assertLess(len(text.encode()), 32768)

    def test_exact_grid_priority_span_only_tag_and_distinct_doi_cap(self):
        data = dataset(('a-span', 'b-exact', 'c-duplicate-doi', 'd-exact', 'e-exact'))
        for row, axis in zip(data[2][:3], ['[300,400]', '[310,410]', '[320,420]']):
            row['x'] = axis
        for rows in data:
            for row in rows:
                if row['SID'] == 'c-duplicate-doi':
                    row['DOI'] = '10.1234/b-exact'
        result = select(data)
        self.assertEqual([row['SID'] for row in result['candidates']], ['b-exact', 'd-exact', 'e-exact'])
        self.assertEqual(result['counts']['sampleSpanOnly'], 1)
        fallback = select(tuple(rows[:limit] for rows, limit in zip(data, [2, 2, 6])))
        self.assertEqual([row['temperatureMatch'] for row in fallback['candidates']], ['exact-decimal-grid', 'span-only'])
        self.assertEqual(fallback['candidates'][1]['commonTemperatureCount'], 0)

    def test_common_temperatures_use_exact_decimal_not_binary64_or_span_only(self):
        data = dataset(('a',))
        data[2][0]['x'] = '[300.00000000000000001,500]'
        data[2][1]['x'] = '[300.00000000000000002,500]'
        data[2][2]['x'] = '[300,500]'
        result = select(data)
        self.assertEqual(result['candidates'][0]['commonTemperatureCount'], 1)
        self.assertEqual(result['counts']['sampleSpansOverlap'], 1)
        self.assertEqual(float('300.00000000000000001'), float('300.00000000000000002'))

    def test_order_and_target_magnitude_cannot_choose_a_favorable_candidate(self):
        data = dataset(('a', 'b', 'c', 'd'))
        expected = [row['SID'] for row in select(data)['candidates']]
        for row in data[2]:
            row['y'] = '[-999,-888]' if row['prop_y'] == 'Seebeck coefficient' else '[9999,8888]'
        actual = select(tuple(list(reversed(rows)) for rows in data))
        self.assertEqual([row['SID'] for row in actual['candidates']], expected)

    def test_ambiguous_second_curve_is_not_silently_selected_even_if_malformed(self):
        data = dataset(('a',))
        duplicate = copy.deepcopy(data[2][0]); duplicate['y'] = '[null]'
        data[2].append(duplicate)
        result = select(data)
        self.assertEqual(result['candidates'], [])
        self.assertEqual(result['counts']['sampleAmbiguousCurveVariants'], 1)

    def test_axis_units_sign_and_finite_guards_preserve_failure_counts(self):
        for index, field, value, reason in [
            (0, 'x', '[300,300]', 'DUPLICATE_TEMPERATURE_AXIS'),
            (0, 'x', '[500,300]', 'TEMPERATURE_AXIS_NOT_INCREASING'),
            (0, 'x', '[0,300]', 'TEMPERATURE_NOT_POSITIVE'),
            (0, 'y', '[1e-999,1]', 'CURVE_UNREPRESENTABLE'),
            (0, 'y', '[NaN,1]', 'NONFINITE_JSON'),
            (1, 'y', '[-1,2]', 'NEGATIVE_CONDUCTIVITY'),
            (2, 'y', '[0,2]', 'NONPOSITIVE_THERMAL_CONDUCTIVITY'),
            (2, 'unit_y', 'W/cm/K', 'curveLabelOrUnitMismatch'),
        ]:
            data = dataset(('a',)); data[2][index][field] = value
            result = select(data)
            self.assertEqual(result['candidates'], [])
            self.assertEqual(result['counts'][reason], 1)

    def test_resistivity_does_not_become_direct_conductivity(self):
        data = dataset(('a',))
        data[2][1]['prop_y'] = 'Electrical resistivity'; data[2][1]['unit_y'] = 'ohm*m'
        result = select(data)
        self.assertEqual(result['candidates'], [])
        self.assertEqual(result['counts']['sampleMissingRequiredProperty'], 1)

    def test_reference_holes_doi_disagreement_and_unresolved_sample_json_remain_counts(self):
        data = dataset(('a',))
        data[0][0]['DOI'] = 'not-a-DOI'
        result = select(data)
        self.assertEqual(result['counts']['paperDOIInvalid'], 1); self.assertEqual(result['candidates'], [])
        data = dataset(('a',)); data[2][0]['DOI'] = '10.1234/other'
        self.assertEqual(select(data)['counts']['curveDOIConflict'], 1)
        data = dataset(('a',)); data[1][0]['sample_info'] = '{"Form":1,"Form":2}'
        self.assertEqual(select(data)['counts']['sampleInfoUnresolved'], 1)
        data = dataset(('a',)); data[0].clear()
        result = select(data)
        self.assertEqual(result['counts']['sampleMissingPaper'], 1); self.assertEqual(result['counts']['curveMissingPaper'], 3)
        self.assertEqual(result['candidates'], [])

    def test_doi_and_formula_labels_are_bounded_without_prose_or_symbolic_chemistry(self):
        self.assertEqual(MODULE.doi(' https://doi.org/10.1234/AbC '), '10.1234/abc')
        for value in ['<script>', 'https://example.com/a', '10.1/x', '10.1234/x?contact=private']:
            self.assertIsNone(MODULE.doi(value))
        for value in ['Bi2Te3', 'Al2(SO4)3', 'Pb0.98Na0.02Te']:
            self.assertEqual(MODULE.formula(value, ELEMENTS), value)
        for value in ['Bi₂Te₃', 'Bi2Te3 sample', '<script>', 'Al0', 'Na()', 'Xx2O3', 'Bi2-xSbxTe3']:
            self.assertIsNone(MODULE.formula(value, ELEMENTS))

    def test_only_allowlisted_short_category_labels_leave_private_source_memory(self):
        data = dataset(('a',))
        data[1][0]['sample_info'] = json.dumps({'Form': {'category': 'bulk', 'comment': 'SECRET'},
                                             'ThermalMeasurement': {'category': '<script>SECRET</script>'},
                                             'Direction': {'category': 'PRIVATE direction guess'},
                                             'ElectricalMeasurement': {'category': 'x' * 65}})
        result = select(data)
        self.assertEqual(result['candidates'][0]['sourceCategories'], {'Form': 'bulk'})
        self.assertEqual(result['counts']['sampleCategoryWithheld'], 2)
        self.assertNotIn('SECRET', json.dumps(result))

    def test_duplicate_paper_or_composite_sample_identity_rejects(self):
        data = dataset(('a',)); data[0].append(copy.deepcopy(data[0][0]))
        with self.assertRaises(MODULE.GUARD.InspectionError):
            select(data)
        data = dataset(('a',)); data[1].append(copy.deepcopy(data[1][0]))
        with self.assertRaises(MODULE.GUARD.InspectionError):
            select(data)


if __name__ == '__main__':
    unittest.main()
