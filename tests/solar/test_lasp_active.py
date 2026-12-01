"""First-party synthetic Decimal/Fraction fixtures; never invoke acquisition main."""
from copy import deepcopy
from decimal import Decimal
from fractions import Fraction
import importlib.util
import json
from pathlib import Path
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location('cd_lasp_active_tests', ROOT / 'solar-pipeline/convert-lasp-active.py')
M = importlib.util.module_from_spec(SPEC); SPEC.loader.exec_module(M)
POLICY, POLICY_HASH = M.load_policy()


def profile():
    p = deepcopy(POLICY)
    p.update(sourceRows=2366, sourceLastNm='2480.5')
    return p


def rows(affine=False, count=2366):
    for i in range(count):
        x = Decimal('115.5') + i
        yield (x, Decimal(1) + x / 1000 if affine else Decimal(1), Decimal('.1'))


def project(source=None, p=None):
    return M.project(rows() if source is None else source, p or profile(), 'a' * 64,
                     '{"scope":"synthetic-fixture"}', POLICY_HASH, scope='synthetic-fixture')


class Tests(unittest.TestCase):
    def rejected(self, code, work):
        with self.assertRaises(M.ActiveError) as found:
            work()
        self.assertEqual(found.exception.code, code)

    def test_policy_fixed_source_identity_and_unchanged_sample_cap(self):
        self.assertEqual((POLICY['sourceRows'], POLICY['sourceBytes'], POLICY['activeSamples']), (199885, 10305808, 2366))
        self.assertEqual(POLICY['sourceSHA256'], 'e63693db630363c0263847154a6aec4c3828d94ac13605dab27949de58f19bc1')
        self.assertIn('samples: 4096', (ROOT / 'packages/spectra/src/constants.ts').read_text())

    def test_policy_unknown_fields_or_changed_constants_cannot_reuse_closed_profile(self):
        for mutate in [lambda p: p['constants'].update(hJs='1'), lambda p: p.update(unreviewed=True)]:
            p = deepcopy(POLICY); mutate(p)
            with patch.object(Path, 'read_bytes', return_value=json.dumps(p).encode()):
                self.rejected('POLICY_IDENTITY', M.load_policy)

    def test_constant_full_support_analytic_integral_and_all_active_knots(self):
        b = project()
        self.assertEqual(b['fullReference']['powerDecimal'], '2365.0')
        self.assertEqual(b['fullReference']['powerRational'], {'numerator': '2365', 'denominator': '1'})
        self.assertEqual(len(b['active']['samples']), 2366)
        self.assertEqual([p['sourceIndex'] for p in b['active']['samples'][:-1]], list(range(2365)))
        self.assertIsNone(b['active']['samples'][-1]['sourceIndex'])
        self.assertEqual([p['x'] for p in b['active']['samples'][:-1]], [115.5 + i for i in range(2365)])

    def test_affine_full_power_analytic_oracle_and_rational_boundary(self):
        b = project(rows(True))
        self.assertEqual(Decimal(b['fullReference']['powerDecimal']), Decimal('5434.77'))
        exact_cut = Fraction(662607015, 10**42) * 299792458 * 10**9 * Fraction(10**28, 1602176634) * 2
        last = b['active']['samples'][-1]
        self.assertEqual(last['x'], float(exact_cut))
        self.assertEqual(last['y'], float(1 + exact_cut / 1000))
        self.assertEqual(b['active']['cutoffRational'], M.ratio(exact_cut))

    def test_inactive_tail_changes_full_denominator_without_changing_active_points(self):
        a = project()
        # The final raw point is beyond cutoff; it also affects the interpolated boundary.
        # Add a still later point so this changed tail cannot affect any active ordinate.
        p = profile(); p.update(sourceRows=2367, sourceLastNm='2481.5')
        base = list(rows(count=2367)); altered = base[:-1] + [(base[-1][0], Decimal(3), Decimal('.1'))]
        b, c = project(base, p), project(altered, p)
        self.assertEqual(b['active'], c['active'])
        self.assertEqual(Decimal(c['fullReference']['powerDecimal']) - Decimal(b['fullReference']['powerDecimal']), 1)
        self.assertNotEqual(a['fullReference']['supportNm'], b['fullReference']['supportNm'])

    def test_exact_float_rounding_errors_are_numerical_not_uncertainty(self):
        b = project()
        observed = b['rounding']['uncertaintyMaxAbsErrorWPerM2PerNm']
        self.assertEqual(Fraction(int(observed['numerator']), int(observed['denominator'])), abs(Fraction.from_float(.1) - Fraction(1, 10)))
        self.assertIsNone(b['fullReference']['uncertainty'])
        self.assertFalse(b['scientificAdmission']); self.assertFalse(b['slmeValidated'])

    def test_binary_positive_underflow_and_overflow_are_not_silently_zero(self):
        self.rejected('BINARY64_RANGE', lambda: M.binary(Fraction(1, 10**400)))
        self.rejected('BINARY64_RANGE', lambda: M.binary(Decimal('1e400')))
        self.assertEqual(M.binary(Fraction(1, 8)), (.125, Fraction(0)))

    def test_exact_row_count_short_extra_and_bad_grid_refuse(self):
        self.rejected('SOURCE_ROW_COUNT', lambda: project(rows(count=2365)))
        self.rejected('SOURCE_ROW_COUNT', lambda: project(rows(count=2367)))
        bad = list(rows()); bad[10] = (Decimal('125.6'), Decimal(1), Decimal(0))
        self.rejected('SOURCE_GRID', lambda: project(bad))

    def test_nonfinite_negative_nondecimal_and_zero_power_refuse(self):
        for value in [Decimal('NaN'), Decimal('-1'), 1.0]:
            self.rejected('SOURCE_NUMERIC', lambda: project([(Decimal('115.5'), value, Decimal(0))]))
        self.rejected('INDEPENDENT_POWER_DISAGREEMENT', lambda: project((x, Decimal(0), u) for x, _, u in rows()))

    def test_missing_cutoff_or_altered_active_count_refuse(self):
        p = profile(); p['activeSamples'] = 2365
        self.rejected('ACTIVE_KNOT_COUNT', lambda: project(p=p))
        p = profile(); p.update(sourceRows=2, sourceLastNm='116.5')
        self.rejected('ACTIVE_KNOT_COUNT', lambda: project(rows(count=2), p))

    def test_reviewed_raw_hash_mismatch_refuses_before_numeric_parse(self):
        source = {'bytes': 1, 'sha256': 'a' * 64}
        with patch.object(M.CSV, 'inspect_csv') as parser:
            self.rejected('REVIEWED_SOURCE_MISMATCH', lambda: M.convert(b'x', POLICY, source, POLICY_HASH))
            parser.assert_not_called()

    def test_exact_bundle_text_envelope_preserves_python_bytes_without_js_canonical_claim(self):
        text = M.canonical(project()) + '\n'
        envelope = json.dumps({'bundleText': text, 'bundleSHA256': M.digest(text.encode())})
        restored = json.loads(envelope)
        self.assertEqual(M.digest(restored['bundleText'].encode()), restored['bundleSHA256'])
        self.assertLess(len(envelope.encode()), POLICY['bounds']['bundleBytes'])

    def test_workflow_contains_only_guarded_hosted_acquisition_and_explicit_data_artifact(self):
        text = (ROOT / '.github/workflows/solar-active-reference.yml').read_text()
        for part in ['HOSTED_EXECUTION_AUTHORIZED', 'github.event.repository.default_branch', 'persist-credentials: false', 'timeout-minutes: 15', 'solar-active-reference-evidence/bundle.json']:
            self.assertIn(part, text)
        self.assertNotIn('pip install', text)
        self.assertNotIn('G173', text)


if __name__ == '__main__':
    unittest.main()
