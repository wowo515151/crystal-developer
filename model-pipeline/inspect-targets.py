"""Hosted-only aggregate inspection of the already pinned inert JARVIS snapshot.

This does not train, admit, normalize or publish any model/property mapping.
"""
from collections import Counter
import hashlib
import importlib.util
import json
import math
import os
from pathlib import Path
import sys
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]
FIELDS = ('formation_energy_peratom', 'optb88vdw_bandgap', 'mbj_bandgap', 'slme',
          'density', 'bulk_modulus_kv', 'shear_modulus_gv', 'n-Seebeck', 'p-Seebeck',
          'n-powerfact', 'p-powerfact', 'ncond', 'pcond', 'nkappa', 'pkappa', 'ehull')
JOINT = {'pv_raw_scalars': ('formation_energy_peratom', 'mbj_bandgap', 'slme', 'density'),
         'ceramic_raw_scalars': ('density', 'bulk_modulus_kv', 'shear_modulus_gv'),
         'n_transport_electronic_only': ('n-Seebeck', 'ncond', 'nkappa'),
         'p_transport_electronic_only': ('p-Seebeck', 'pcond', 'pkappa')}


def load_pipeline():
    spec = importlib.util.spec_from_file_location('cd_pinned_data_controller', ROOT / 'data-pipeline/pipeline.py')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def finite(value):
    return type(value) in (float, int) and math.isfinite(value)


def shape(value):
    if finite(value):
        return 'finite-number'
    if value is None:
        return 'null'
    if isinstance(value, str):
        return 'string'
    if isinstance(value, bool):
        return 'boolean'
    if isinstance(value, list):
        return 'array'
    if isinstance(value, dict):
        return 'object'
    return 'source-nonfinite-or-unsupported'


def inspect(records, controller):
    summaries = {key: {'shapes': Counter(), 'finite': 0, 'negative': 0, 'zero': 0,
                        'positive': 0, 'minimum': None, 'maximum': None} for key in FIELDS}
    joint = Counter()
    ids, chemistry, spacegroups = set(), Counter(), Counter()
    count = 0
    for row in records:
        count += 1
        jid = row.get('jid')
        if not isinstance(jid, str) or not controller.re.fullmatch(r'JVASP-[1-9][0-9]{0,9}', jid) or jid in ids:
            controller.fail('SOURCE_ID_INVALID_OR_DUPLICATE')
        ids.add(jid)
        for key, summary in summaries.items():
            if key not in row:
                summary['shapes']['absent'] += 1
                continue
            value = row[key]
            summary['shapes'][shape(value)] += 1
            if finite(value):
                summary['finite'] += 1
                summary['negative' if value < 0 else 'positive' if value > 0 else 'zero'] += 1
                summary['minimum'] = value if summary['minimum'] is None else min(value, summary['minimum'])
                summary['maximum'] = value if summary['maximum'] is None else max(value, summary['maximum'])
        for name, keys in JOINT.items():
            if all(finite(row.get(key)) for key in keys):
                joint[name] += 1
        atoms = row.get('atoms')
        elements = atoms.get('elements') if isinstance(atoms, dict) else None
        if isinstance(elements, list) and 0 < len(elements) <= 10000 and all(isinstance(e, str) and controller.re.fullmatch(r'[A-Z][a-z]?', e) for e in elements):
            chemistry['-'.join(sorted(set(elements)))] += 1
        sg = row.get('spg_number')
        if type(sg) is int and 1 <= sg <= 230:
            spacegroups[sg] += 1
    if count != 93902:
        controller.fail('PINNED_RECORD_COUNT_MISMATCH')
    for summary in summaries.values():
        summary['shapes'] = dict(sorted(summary['shapes'].items()))
        if sum(summary['shapes'].values()) != count:
            controller.fail('AGGREGATE_COUNT_MISMATCH')
    return {'records': count, 'fields': summaries, 'jointFiniteRawFields': dict(joint),
            'chemicalSystemGroups': len(chemistry), 'largestChemicalSystemGroups': sorted(chemistry.values(), reverse=True)[:10],
            'sourceSpaceGroupLabels': len(spacegroups), 'largestSourceSpaceGroupGroups': sorted(spacegroups.values(), reverse=True)[:10],
            'caution': 'Raw joint finite fields do not prove compatible context, units, target definitions or complete physical dependencies. Source space-group labels are not native prototype classifications.'}


def main():
    report = {'schema': 1, 'task': 'R2-model-data-inspection', 'state': 'running',
              'sourceRepository': os.environ.get('GITHUB_REPOSITORY'), 'sourceCommit': os.environ.get('GITHUB_SHA'),
              'sourceRef': os.environ.get('GITHUB_REF'), 'workflowRunId': os.environ.get('GITHUB_RUN_ID'),
              'workflowRunAttempt': os.environ.get('GITHUB_RUN_ATTEMPT'),
              'limitations': ['Aggregate inspection only; no training, model admission, active data pack, property normalization or R2 acceptance.',
                             'No raw records, source code, model coefficients or executable artifacts are returned.',
                             'Electronic thermal conductivity is never total thermal conductivity; no lattice term is invented.',
                             'Raw scalar labels cannot establish experimental conditions, fixed SLME assumptions, elastic averaging or a compatible training target.',
                             'No source-reported formula/space-group label is a trusted classification of a new hypothetical structure.']}
    controller = None
    phase = 'load-first-party-controller'
    try:
        if len(sys.argv) != 1:
            raise ValueError()
        controller = load_pipeline()
        pins = json.loads((ROOT / 'data-pipeline/reviewed-pins.json').read_bytes())
        phase = 'hosted-environment'
        controller.assert_hosted(pins)
        controller.source_identity(pins['source'])
        report['python'] = pins['python']
        phase = 'publisher-metadata'
        report['publisherMetadata'] = controller.verify_metadata(pins['source'], pins['bounds'])
        with tempfile.TemporaryDirectory(prefix='cd-model-target-inspect-') as temporary:
            archive_path = Path(temporary) / 'numeric.zip'
            phase = 'acquisition'
            report['acquisition'] = controller.acquire(pins['source'], archive_path)
            report['retrievedAt'] = controller.utc()
            phase = 'bounded-inert-archive'
            with zipfile.ZipFile(archive_path) as archive:
                entry = controller.normalization.inspect_archive(archive, pins['bounds'], pins['source']['archiveEntry'])
                with archive.open(entry) as body:
                    phase = 'aggregate-target-inspection'
                    report['inspection'] = inspect(controller.normalization.iter_records(body, pins['bounds']), controller)
        report['temporarySourceRemoved'] = not Path(temporary).exists()
        if not report['temporarySourceRemoved']:
            controller.fail('TEMPORARY_SOURCE_CLEANUP_FAILED')
        report['state'] = 'succeeded'
        code = 0
    except Exception as error:
        report['state'] = 'failed'
        report['failure'] = controller.safe_failure(error, phase) if controller else {'stage': phase, 'code': 'FIRST_PARTY_SETUP_FAILED'}
        code = 1
    files = ['model-pipeline/inspect-targets.py', '.github/workflows/model-target-inspection.yml', 'docs/model-data-review.md',
             'data-pipeline/pipeline.py', 'data-pipeline/normalization.py', 'data-pipeline/reviewed-pins.json']
    report['sourceHashes'] = {file: hashlib.sha256((ROOT / file).read_bytes()).hexdigest() for file in files}
    destination = ROOT / 'model-target-inspection-evidence/report.json'
    text = json.dumps(report, indent=2, allow_nan=False) + '\n'
    if len(text.encode('utf-8')) > 1024 * 1024:
        raise RuntimeError('METADATA_REPORT_BOUND')
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_text(text, encoding='utf-8')
    return code


if __name__ == '__main__':
    sys.exit(main())
