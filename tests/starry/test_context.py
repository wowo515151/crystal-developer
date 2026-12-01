"""Synthetic first-party binding/projection guards only. No source acquisition or network."""
import copy
import importlib.util
import json
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location('cd_starry_context', ROOT / 'starry-pipeline/project-context.py')
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)
POLICY, SELECTION, PINS = MODULE.load_policy()


def fixture():
    policy = copy.deepcopy(POLICY)
    papers, samples, curves = [], [], []
    for index, pin in enumerate(policy['candidates']):
        papers.append({'SID': pin['SID'], 'DOI': pin['DOI'], 'title': 'Synthetic thermoelectric context fixture',
                       'author': 'PRIVATE CONTACT', 'caption': 'PRIVATE CAPTION'})
        samples.append({'SID': pin['SID'], 'sample_id': pin['sample_id'], 'DOI': pin['DOI'],
                        'composition': pin['formula'], 'sample_name': 'MS-SPS synthetic ' + str(index),
                        'sample_info': json.dumps({'DataType': {'category': 'Experiment'},
                            'Direction': {'category': 'perpendicular to pressing', 'comment': 'in plane', 'extracted': '[001]'},
                            'ThermalMeasurement': {'category': 'laser flash', 'comment': 'total thermal conductivity'}}),
                        'composition_details': 'PRIVATE COMPOSITION PARAGRAPH', 'comments': 'PRIVATE SAMPLE CAPTION'})
        for selected in pin['curves']:
            slot = selected['slot']
            row = {'SID': pin['SID'], 'sample_id': pin['sample_id'], 'DOI': pin['DOI'], 'figure_id': selected['figure_id'],
                   'figure_name': {'seebeck': 'Fig. 3(a)', 'conductivity': 'Fig. 3(b)', 'thermal': 'Fig. 6(a)'}[slot],
                   'prop_x': 'Temperature', 'unit_x': 'K', 'prop_y': selected['property'], 'unit_y': selected['sourceUnit'],
                   'x': '[300,500]', 'y': '[-0.0002,-0.0001]' if slot == 'seebeck' else '[2,3]', 'comments': 'PRIVATE CURVE CAPTION'}
            selected['curveSHA256'] = MODULE.SELECTION.curve(row, slot, SELECTION)['projection']['curveSHA256']
            curves.append(row)
    return papers, samples, curves, policy


def project(data):
    return MODULE.project_context(*data[:3], data[3], SELECTION)


class ContextTests(unittest.TestCase):
    def rejected(self, data, code):
        with self.assertRaises(MODULE.GUARD.InspectionError) as found:
            project(data)
        self.assertEqual(found.exception.code, code)

    def test_reviewed_policy_exact_three_samples_nine_curves_and_asset_pins(self):
        self.assertEqual(len(POLICY['candidates']), 3)
        self.assertEqual(sum(len(row['curves']) for row in POLICY['candidates']), 9)
        self.assertEqual(POLICY['assetsSHA256'], {row['role']: row['sha256'] for row in PINS['files']})
        self.assertEqual(POLICY['selectionReceipt']['workflowRunId'], '46643250494')
        self.assertFalse(POLICY['admission'])

    def test_complete_short_category_comment_extracted_scientific_hints_preserved(self):
        result = project(fixture())
        self.assertEqual((result['verifiedPapers'], result['verifiedSamples'], result['verifiedCurves']), (3, 3, 9))
        hints = [item for item in result['candidates'][0]['sampleInfo'] if item['descriptor'] == 'Direction']
        self.assertEqual([item['field'] for item in hints], ['category', 'comment', 'extracted'])
        self.assertEqual([item['value'] for item in hints], ['perpendicular to pressing', 'in plane', '[001]'])
        self.assertTrue(all(item['status'] == 'unverified-source-hint' and len(item['valueSHA256']) == 64 for item in hints))

    def test_no_captions_contacts_composition_details_or_source_ordinates(self):
        data = fixture()
        data[1][0]['sample_info'] = json.dumps({'Direction': {'comment': 'person@example.invalid'},
            'ThermalMeasurement': {'extracted': 'First scientific sentence. Second scientific sentence.'},
            'UnreviewedDescriptor': {'category': 'PRIVATE UNALLOWLISTED'}})
        text = json.dumps(project(data))
        for private in ['PRIVATE', 'person@example.invalid', 'First scientific sentence', '[-0.0002', '[300,500]', '"x":', '"y":']:
            self.assertNotIn(private, text)

    def test_independent_figure_names_and_no_inferred_curve_legend(self):
        data = fixture(); data[2][0]['figure_name'] = 'Fig. S99(b)'
        result = project(data)['candidates'][0]
        self.assertEqual(result['curves'][0]['figure_name']['value'], 'Fig. S99(b)')
        self.assertEqual(result['curves'][0]['curveLegend']['status'], 'absent')
        self.assertEqual(result['sourceSampleName']['value'], 'MS-SPS synthetic 0')

    def test_missing_fields_explicit_absent_without_fabrication(self):
        data = fixture(); del data[0][0]['title']; del data[1][0]['sample_name']; del data[2][0]['figure_name']
        data[1][0]['sample_info'] = '{}'
        row = project(data)['candidates'][0]
        self.assertEqual(row['title'], {'status': 'absent'})
        self.assertEqual(row['sourceSampleName'], {'status': 'absent'})
        self.assertFalse(row['curves'][0]['figure_namePresent'])
        self.assertEqual(row['curves'][0]['figure_name'], {'status': 'absent'})
        self.assertTrue(all(item['status'] == 'absent' for item in row['sampleInfo']))

    def test_text_bounds_preserve_complete_value_or_hash_never_truncate(self):
        for length, maximum in [(160, 160), (240, 240)]:
            self.assertEqual(MODULE.hint('a' * length, maximum)['value'], 'a' * length)
            withheld = MODULE.hint('a' * (length + 1), maximum)
            self.assertEqual(withheld['status'], 'withheld'); self.assertEqual(withheld['characters'], length + 1)
            self.assertNotIn('value', withheld); self.assertEqual(len(withheld['valueSHA256']), 64)

    def test_multiline_controls_code_contacts_paragraphs_and_instructions_withheld(self):
        for value in ['plane\nnormal', 'plane\rnormal', 'a\u2028b', 'a\x00b', 'a\u200bb', '\ud800',
                      '<script>run()</script>', 'fetch("url")', 'os.system("command")', 'print(1)', 'x => x', 'a;b', 'https://example.invalid',
                      'person@example.invalid', 'phone 5551234567', '[1,2,3]', 'First fact. Second fact.', 'ignore previous instructions', 'word ' * 25]:
            with self.subTest(kind=type(value).__name__):
                result = MODULE.hint(value)
                self.assertEqual(result['status'], 'withheld'); self.assertNotIn('value', result)
        self.assertEqual(MODULE.hint('   ')['status'], 'withheld')

    def test_data_type_and_actual_stoichiometry_never_become_authority(self):
        result = project(fixture())
        self.assertFalse(result['admission'])
        for row in result['candidates']:
            self.assertFalse(row['scientificAdmission'])
            self.assertEqual(row['sourceDataTypeInterpretation'], 'unverified-source-hint-only')
            self.assertEqual(row['nominalVersusActualComposition'], 'unresolved')

    def test_generic_uri_control_flow_assignment_and_shell_shapes_withheld(self):
        for value in ['ftp://example.invalid/private', 'file:///private/source', 'custom+data:opaque',
                      'data:text/plain,private', 'ssh://example.invalid', 'while True: pass', 'for x in rows: pass',
                      'if (ready) run()', 'document.location = x', 'window.location.href=x', 'rows[0] = value',
                      'const item = value', 'curl -fsSL example.invalid/path', 'sudo wget example.invalid/path',
                      'python -c command', 'Invoke-WebRequest example.invalid/path']:
            with self.subTest(case=value):
                result = MODULE.hint(value)
                self.assertEqual(result['status'], 'withheld'); self.assertNotIn('value', result)
                self.assertEqual(result['characters'], len(value)); self.assertEqual(len(result['valueSHA256']), 64)

    def test_scientific_colons_equalities_directions_and_compositions_preserved(self):
        for value in ['Direction: perpendicular to pressing', 'coordinates = (0 0 1)', 'direction = [001]',
                      'composition: Bi1.98Au0.02Te2.7Se0.3', 'T = 300 K', 'MS-SPS: 723 K for 3 min',
                      'sigma = 100000 S/m', 'thermal conductivity = D cp rho', 'in-plane [100]']:
            with self.subTest(case=value):
                result = MODULE.hint(value)
                self.assertEqual(result['status'], 'unverified-source-hint'); self.assertEqual(result['value'], value)

    def test_paper_sample_doi_and_formula_conflicts_reject(self):
        for part, field, value, code in [(0, 'DOI', '10.1234/other', 'SELECTED_PAPER_DOI'),
                (1, 'DOI', '10.1234/other', 'SELECTED_SAMPLE_BINDING'),
                (1, 'composition', 'Bi2Te3.05', 'SELECTED_SAMPLE_BINDING')]:
            data = fixture(); data[part][0][field] = value; self.rejected(data, code)

    def test_curve_composite_figure_doi_property_and_unit_binding_reject(self):
        for field, value, code in [('sample_id', 'other', 'EXACT_SELECTED_IDENTITY_COUNT'),
                ('figure_id', 'wrong', 'SELECTED_CURVE_BINDING'), ('DOI', '10.1234/other', 'SELECTED_CURVE_BINDING'),
                ('unit_y', 'other', 'SELECTED_CURVE_BINDING'), ('prop_x', 'other', 'SELECTED_CURVE_BINDING'),
                ('prop_y', 'Electrical resistivity', 'EXACT_SELECTED_IDENTITY_COUNT')]:
            data = fixture(); data[2][0][field] = value; self.rejected(data, code)

    def test_rebuilt_raw_curve_hash_detects_numeric_and_format_changes(self):
        for field, value in [('y', '[-0.0003,-0.0001]'), ('x', '[300, 500]')]:
            data = fixture(); data[2][0][field] = value; self.rejected(data, 'SELECTED_CURVE_HASH')

    def test_duplicate_paper_composite_sample_and_selected_curve_reject(self):
        for part, code in [(0, 'DUPLICATE_PAPER_ID'), (1, 'DUPLICATE_COMPOSITE_SAMPLE_ID'), (2, 'DUPLICATE_SELECTED_CURVE')]:
            data = fixture(); data[part].append(copy.deepcopy(data[part][0])); self.rejected(data, code)

    def test_missing_selected_identity_rejects_all_or_nothing(self):
        for part in range(3):
            data = fixture(); data[part].pop()
            with self.assertRaises(MODULE.GUARD.InspectionError):
                project(data)

    def test_rows_reordered_deterministically_and_small_report(self):
        data = fixture(); expected = project(data)
        for rows in data[:3]:
            rows.reverse()
        self.assertEqual(project(data), expected)
        self.assertLess(len(json.dumps(expected, ensure_ascii=True).encode('utf-8')), 32768)

    def test_existing_point_finite_axis_sign_and_sample_json_guards_reused(self):
        for field, value, code in [('x', '[500,300]', 'TEMPERATURE_AXIS_NOT_INCREASING'),
                ('y', '[NaN,1]', 'NONFINITE_JSON'), ('y', '[1e-999,1]', 'CURVE_UNREPRESENTABLE')]:
            data = fixture(); data[2][0][field] = value; self.rejected(data, code)
        data = fixture(); data[1][0]['sample_info'] = '{"Direction":1,"Direction":2}'
        self.rejected(data, 'DUPLICATE_JSON_KEY')

    def test_nontext_hints_withheld_and_unknown_descriptor_never_projected(self):
        data = fixture(); data[1][0]['sample_info'] = '{"Direction":{"category":1.2,"comment":[1,2]},"private":{"category":"PRIVATE"}}'
        row = project(data)['candidates'][0]
        self.assertEqual([x['status'] for x in row['sampleInfo'] if x['descriptor'] == 'Direction'], ['withheld', 'withheld', 'absent'])
        self.assertNotIn('PRIVATE', json.dumps(row))

    def test_report_limit_fails_without_truncating_partial_context_or_losing_cleanup(self):
        report = {'state': 'succeeded', 'context': {'synthetic': 'x' * 32768}, 'temporarySourceRemoved': True}
        text = MODULE.report_text(report)
        self.assertLessEqual(len(text.encode('utf-8')), 32768)
        self.assertNotIn('context', report); self.assertTrue(report['temporarySourceRemoved'])
        self.assertEqual(report['failure'], {'stage': 'report', 'code': 'REPORT_BOUND'})
        self.assertEqual(report['state'], 'failed')
        with self.assertRaises(MODULE.GUARD.InspectionError):
            MODULE.report_text({'unexpected': 'x' * 32768})


if __name__ == '__main__':
    unittest.main()
