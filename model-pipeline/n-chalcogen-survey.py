"""One distinct-domain availability survey; no labels, features, fitting or values.

Only first-party structural/grouping and exact-source guards are reused. Scalar
finiteness and bounded array shape are availability diagnostics, never new target
definitions or scientific qualification. Local tests use synthetic records only.
"""
from collections import Counter
from enum import Enum
import hashlib
import importlib.util
import json
import math
import os
from pathlib import Path
import re
import sys
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]
POLICY_SHA256 = '57b298bbeee68e700bfbf702b533146844e9dc90076d5503f6b72e7238f763d7'
FILES = ['model-pipeline/n-chalcogen-survey-policy.json', 'model-pipeline/n-chalcogen-survey.py',
         'tests/model-training/test_n_chalcogen_survey.py', 'docs/n-chalcogen-survey.md',
         '.github/workflows/n-chalcogen-survey.yml']


class SurveyError(ValueError):
    def __init__(self, code):
        self.code = code
        super().__init__('N/chalcogen availability survey rejected')


def reject(code):
    raise SurveyError(code)


def owned(name, relative):
    spec = importlib.util.spec_from_file_location(name, ROOT / relative)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


PANELS = owned('cd_nch_existing_panels', 'model-pipeline/survey-formation-panels.py')
SURVEY, AUDIT = PANELS.SURVEY, PANELS.AUDIT
digest = SURVEY.digest
ROLES = SURVEY.PARTITIONS
STATES = ('absent', 'unknown', 'source-nonfinite', 'nonfinite-number', 'finite-scalar',
          'boolean', 'string', 'object', 'empty-array', 'finite-vector', 'finite-matrix',
          'finite-array', 'nonfinite-array', 'nonnumeric-array', 'array-work-bound', 'other', 'volume-inputs')


def validate_policy(policy):
    if digest(policy) != POLICY_SHA256:
        reject('SURVEY_POLICY_MISMATCH')


def load_policy():
    raw = (ROOT / FILES[0]).read_bytes()
    if len(raw) > 32768:
        reject('POLICY_BOUND')
    policy = json.loads(raw, object_pairs_hook=AUDIT._unique)
    validate_policy(policy)
    return policy


def dependencies(policy, pins):
    validate_policy(policy)
    old_source = SURVEY.load_policy()
    old_panel = PANELS.load_policy()
    if (digest(old_source) != policy['sourcePolicySHA256'] or digest(old_panel) != policy['panelPolicySHA256']
            or policy['source'] != old_source['source'] or policy['oldExposure']['domain'] != old_source['domain']
            or policy['observationFields'] != old_source['observationFields']):
        reject('FROZEN_DEPENDENCY_MISMATCH')
    SURVEY.validate_pins(policy, pins)
    return old_source


def in_domain(chemistry, domain):
    required = chemistry.intersection(domain['requiredAny']) if 'requiredAny' in domain else domain['requiredElement'] in chemistry
    return bool(required and domain['minimumElements'] <= len(chemistry) <= domain['maximumElements']
                and chemistry <= set(domain['elements']))


def finite_number(value):
    if type(value) not in (int, float):
        return False
    try:
        return math.isfinite(value)
    except OverflowError:
        return False


def classify(value, policy):
    """Return a fixed availability code only; never sign, magnitude or array data."""
    if value is None or type(value) is str and value == 'na':
        return 'unknown'
    if isinstance(value, Enum):
        return 'source-nonfinite'
    if type(value) in (int, float):
        return 'finite-scalar' if finite_number(value) else 'nonfinite-number'
    if type(value) is bool:
        return 'boolean'
    if type(value) is str:
        return 'string'
    if type(value) is dict:
        return 'object'
    if type(value) is not list:
        return 'other'
    if not value:
        return 'empty-array'
    leaves, nodes, nonfinite, nonnumeric = 0, 0, False, False
    def inspect(node, depth):
        nonlocal leaves, nodes, nonfinite, nonnumeric
        nodes += 1
        if depth > policy['bounds']['arrayDepth'] or nodes > 2 * policy['bounds']['arrayLeaves']:
            raise OverflowError
        if type(node) is list:
            if not node or len(node) > policy['bounds']['arrayLeaves']:
                nonnumeric = True
            if len(node) > policy['bounds']['arrayLeaves']:
                raise OverflowError
            child_shapes = [inspect(child, depth + 1) for child in node]
            return ((len(node), child_shapes[0]) if child_shapes and None not in child_shapes
                    and all(shape == child_shapes[0] for shape in child_shapes) else None)
        leaves += 1
        if leaves > policy['bounds']['arrayLeaves']:
            raise OverflowError
        if isinstance(node, Enum) or type(node) in (int, float) and not finite_number(node):
            nonfinite = True
        elif not finite_number(node):
            nonnumeric = True
        return ()
    try:
        shape = inspect(value, 0)
    except OverflowError:
        return 'array-work-bound'
    if nonnumeric or shape is None:
        return 'nonnumeric-array'
    if nonfinite:
        return 'nonfinite-array'
    rank, cursor = 0, shape
    while cursor:
        rank += 1
        cursor = cursor[1]
    return 'finite-vector' if rank == 1 else 'finite-matrix' if rank == 2 else 'finite-array'


def collect(records, policy, pins, *, expected_records=None, on_eligible=None):
    """Private structures/status codes only; default output never contains labels.

    A first-party target controller may capture a record only after structural and
    new-domain eligibility, including old-cohort exclusion. The optional callback
    never chooses membership, and its return value is not retained or reported.
    """
    old_source = dependencies(policy, pins)
    base, elements = AUDIT.load_policy()
    prepared, old, statuses, seen, rejected = [], [], {}, set(), Counter()
    count = outside = 0
    for record in records:
        count += 1
        if count > policy['bounds']['records']:
            reject('RECORD_BOUND')
        if (type(record) is not dict or type(record.get('jid')) is not str
                or not re.fullmatch(r'JVASP-[1-9][0-9]{0,9}', record['jid'])):
            reject('MATERIAL_ID')
        if record['jid'] in seen:
            reject('DUPLICATE_MATERIAL_ID')
        seen.add(record['jid'])
        try:
            if record.get('func') != policy['source']['functional']:
                reject('FUNCTIONAL_UNREVIEWED')
            # This projection keeps prepare_record's target/adverse scans empty.
            item = AUDIT.prepare_record({key: record.get(key) for key in ('jid', 'spg_number', 'atoms')}, base, elements)
        except (SurveyError, AUDIT.AuditError) as error:
            rejected[error.code] += 1
            continue
        chemistry = {name for name, _ in item['composition']}
        if in_domain(chemistry, policy['oldExposure']['domain']):
            old.append(item)
            continue
        if not in_domain(chemistry, policy['domain']):
            outside += 1
            continue
        prepared.append(item)
        if on_eligible is not None:
            on_eligible(record, item)
        statuses[item['materialId']] = {field: classify(record[field], policy) if field in record else 'absent'
                                      for field in policy['observationFields']}
        statuses[item['materialId']][policy['volumeInputKey']] = 'volume-inputs'
    if count != (policy['source']['records'] if expected_records is None else expected_records):
        reject('PINNED_RECORD_COUNT_MISMATCH')
    if len(PANELS.composition_groups(prepared)) > policy['bounds']['compositions']:
        reject('COMPOSITION_BOUND')
    if count != len(prepared) + len(old) + outside + sum(rejected.values()):
        reject('POPULATION_CONSERVATION')
    return {'prepared': prepared, 'old': old, 'statuses': statuses, 'sourceRecords': count,
            'outsideDomainRecords': outside, 'rejections': dict(sorted(rejected.items())), 'oldSource': old_source}


def old_binding(population, policy):
    old = population['old']
    membership = PANELS.assign_membership(old, 'Pchem', population['oldSource'])
    PANELS.check_membership(old, membership, 'Pchem', population['oldSource'])
    actual = {'sourceRecords': len(old), 'compositions': len(PANELS.composition_groups(old)), 'membershipSHA256': digest(membership)}
    if any(actual[key] != policy['oldExposure'][key] for key in actual):
        reject('EXPOSED_COHORT_BINDING_MISMATCH')
    if sum(population['rejections'].values()) != policy['bounds']['structurallyRejectedRecords']:
        reject('STRUCTURAL_DISPOSITION_CHANGED')
    return actual


def availability(rows, statuses, policy):
    groups = PANELS.composition_groups(rows)
    fields = policy['observationFields'] + [policy['volumeInputKey']]
    result = {}
    for field in fields:
        states = Counter(statuses[row['materialId']][field] for row in rows)
        qualified = lambda row: statuses[row['materialId']][field] in ('finite-scalar', 'volume-inputs')
        complete = sum(all(qualified(row) for row in group) for group in groups.values())
        result[field] = {'records': len(rows), 'states': {state: states[state] for state in STATES},
                         'availableRecords': sum(qualified(row) for row in rows), 'compositions': len(groups),
                         'allVariantsAvailableCompositions': complete, 'incompleteCompositions': len(groups) - complete}
    return result


def aggregate(population, policy):
    """Aggregate-only helper; calling it alone does not pass real-source admission."""
    prepared, statuses = population['prepared'], population['statuses']
    membership = PANELS.assign_membership(prepared, 'Pchem', policy)
    overlaps = PANELS.check_membership(prepared, membership, 'Pchem', policy)
    lookup = {row['materialId']: row['role'] for row in membership}
    old_keys = {row['keys']['composition'] for row in population['old']}
    intersection = old_keys.intersection(PANELS.composition_groups(prepared))
    if intersection:
        reject('EXPOSED_COHORT_INTERSECTION')
    partitions = {}
    for role in ROLES:
        rows = [row for row in prepared if lookup[row['materialId']] == role]
        partitions[role] = {'records': len(rows), 'compositions': len(PANELS.composition_groups(rows)),
            'chemistries': len({row['keys']['chemistry'] for row in rows}), 'fieldAvailability': availability(rows, statuses, policy)}
    return {'state': 'label-blind-availability-survey-only', 'policySHA256': digest(policy),
        'sourceRecords': population['sourceRecords'], 'structurallyRejectedRecords': sum(population['rejections'].values()),
        'rejections': population['rejections'], 'excludedOldExposedRecords': len(population['old']),
        'excludedOldExposedCompositions': len(old_keys), 'oldExposedCompositionOverlap': len(intersection),
        'outsideBothDomainsRecords': population['outsideDomainRecords'], 'domainRecords': len(prepared),
        'domainCompositions': len(PANELS.composition_groups(prepared)),
        'domainChemistries': len({row['keys']['chemistry'] for row in prepared}),
        'compositionAliasRows': len(prepared) - len(PANELS.composition_groups(prepared)),
        'exactSourceFrameAliasRows': len(prepared) - len({row['keys']['source-geometry-fingerprint'] for row in prepared}),
        'implementedKeyOverlaps': overlaps, 'membershipSHA256': digest(membership), 'partitions': partitions,
        'fieldAvailability': availability(prepared, statuses, policy),
        'priorFailedCampaigns': policy['oldExposure']['history'],
        'priorReferenceExposure': policy['priorReferenceExposure'],
        'actualPrototypeAudit': {'state': 'unknown', 'overlaps': None},
        'arbitraryEquivalenceAudit': {'state': 'unknown', 'overlaps': None},
        'targetValuesExported': False, 'targetSignsOrRangesInspected': False, 'featuresPrepared': False,
        'trainingPerformed': False, 'scientificAdmission': False, 'freshUnseenPopulationClaim': False}


def survey(records, policy, pins):
    population = collect(records, policy, pins)
    exposed = old_binding(population, policy)
    result = aggregate(population, policy)
    result['excludedOldExposedCohort'] = exposed
    return result


def report_text(report, policy):
    """No list/array, source rows, nonfinite numbers or unbounded prose can leave."""
    def inspect(value, depth=0):
        if depth > 16:
            reject('REPORT_DEPTH_BOUND')
        if type(value) is dict:
            if len(value) > 128 or any(type(key) is not str or len(key) > 256 for key in value):
                reject('REPORT_OBJECT_BOUND')
            for child in value.values():
                inspect(child, depth + 1)
        elif type(value) is str:
            if len(value) > 512 or '\n' in value or '\r' in value:
                reject('REPORT_STRING_BOUND')
        elif value is not None and type(value) not in (bool, int):
            reject('REPORT_NONCOUNT_OR_ARRAY_VALUE')
    inspect(report)
    text = json.dumps(report, indent=2, allow_nan=False) + '\n'
    if len(text.encode()) > policy['bounds']['reportBytes']:
        reject('METADATA_REPORT_BOUND')
    return text


def main():
    report = {'schema': 1, 'task': 'n-chalcogen-distinct-domain-label-blind-survey', 'state': 'running',
        **{key: os.environ.get(env) for key, env in [('sourceRepository', 'GITHUB_REPOSITORY'), ('sourceCommit', 'GITHUB_SHA'),
            ('sourceRef', 'GITHUB_REF'), ('workflowRunId', 'GITHUB_RUN_ID'), ('workflowRunAttempt', 'GITHUB_RUN_ATTEMPT')]},
        'trainingPerformed': False, 'scientificAdmission': False, 'freshUnseenPopulationClaim': False}
    controller, temporary, phase, code = None, None, 'owned-policy', 1
    try:
        if len(sys.argv) != 1:
            reject('NO_COMMAND_LINE_OVERRIDES')
        policy = load_policy()
        controller = owned('cd_nch_exact_source_guard', 'data-pipeline/pipeline.py')
        pins = json.loads((ROOT / 'data-pipeline/reviewed-pins.json').read_bytes(), object_pairs_hook=AUDIT._unique)
        dependencies(policy, pins)
        phase = 'hosted-environment'
        controller.assert_hosted(pins)
        if os.environ.get('HOSTED_EXECUTION_AUTHORIZED') != 'true' or os.environ.get('GITHUB_RUN_ATTEMPT') != '1':
            reject('ONE_AUTHORIZED_FIRST_ATTEMPT_REQUIRED')
        controller.source_identity(pins['source'])
        report['python'] = pins['python']
        phase = 'publisher-metadata'
        report['publisherMetadata'] = controller.verify_metadata(pins['source'], pins['bounds'])
        with tempfile.TemporaryDirectory(prefix='cd-n-chalcogen-survey-') as temporary:
            archive_path = Path(temporary) / 'numeric.zip'
            phase = 'exact-source-acquisition'
            acquisition = controller.acquire(pins['source'], archive_path)
            report['acquisition'] = {key: acquisition[key] for key in ('bytes', 'sha256', 'publisherMD5', 'sha256State')}
            report['retrievedAt'] = controller.utc()
            with zipfile.ZipFile(archive_path) as archive:
                entry = controller.normalization.inspect_archive(archive, pins['bounds'], pins['source']['archiveEntry'])
                with archive.open(entry) as body:
                    phase = 'fixed-domain-label-blind-availability'
                    report['survey'] = survey(controller.normalization.iter_records(body, pins['bounds']), policy, pins)
        if Path(temporary).exists():
            reject('TEMPORARY_SOURCE_CLEANUP_FAILED')
        report['state'], code = 'succeeded-availability-only-no-target-values', 0
    except Exception as error:
        report['state'] = 'failed'
        report['failure'] = ({'stage': phase, 'code': error.code}
            if isinstance(error, (SurveyError, PANELS.PanelError, SURVEY.SurveyError, AUDIT.AuditError))
            else controller.safe_failure(error, phase) if controller else {'stage': phase, 'code': 'FIRST_PARTY_SETUP_FAILED'})
    finally:
        report['temporarySourceRemoved'] = temporary is not None and not Path(temporary).exists()
    files = FILES + ['model-pipeline/survey-formation.py', 'model-pipeline/formation-survey-policy.json',
        'model-pipeline/survey-formation-panels.py', 'model-pipeline/formation-panel-policy.json',
        'model-pipeline/split-audit.py', 'model-pipeline/split-policy.json',
        'packages/contracts/schemas/v1/Element.schema.json', 'data-pipeline/pipeline.py',
        'data-pipeline/normalization.py', 'data-pipeline/reviewed-pins.json']
    report['sourceHashes'] = {name: hashlib.sha256((ROOT / name).read_bytes()).hexdigest() for name in files}
    destination = ROOT / 'n-chalcogen-survey-evidence/report.json'
    text = report_text(report, load_policy())
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_text(text, encoding='utf-8')
    return code


if __name__ == '__main__':
    sys.exit(main())
