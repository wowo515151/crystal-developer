"""One prospective signed formation target on the frozen N/chalcogen population.

The unchanged gap module supplies only target-neutral RBF/selection/metric/run
arithmetic. Its source-gap parser and cohort constructor are never called. The
adapter below supplies signed source references, identity-table features and
final formation-specific proposal metadata; no old globals are monkey-patched.
"""
from collections import Counter
from copy import deepcopy
from enum import Enum
from fractions import Fraction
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
POLICY_SHA256 = 'e6938a9cf7f1823c3970564d54ecdfa70601ed188f786d5405c603fbe277f00a'
FILES = ['model-pipeline/n-chalcogen-formation-policy.json', 'model-pipeline/n-chalcogen-formation-first-fit.py',
         'tests/model-training/test_n_chalcogen_formation.py', 'docs/n-chalcogen-formation.md',
         '.github/workflows/n-chalcogen-formation.yml']


class FormationError(ValueError):
    def __init__(self, code):
        self.code = code
        super().__init__('N/chalcogen formation procedure rejected')


def reject(code):
    raise FormationError(code)


def owned(name, relative):
    spec = importlib.util.spec_from_file_location(name, ROOT / relative)
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


NCH = owned('cd_nch_formation_structural_collector', 'model-pipeline/n-chalcogen-survey.py')
NUM = owned('cd_nch_formation_existing_numeric_runner', 'model-pipeline/gap-pchem-first-fit.py')
PANELS, AUDIT, SURVEY = NCH.PANELS, NCH.AUDIT, NCH.SURVEY
ROLES, RBF, COMMON, digest = NUM.ROLES, NUM.RBF, NUM.COMMON, NUM.digest
HASH_PREIMAGES = {
    'structuredEncoding': 'AUDIT.canonical: CPython-json-sort_keys=True-separators-comma-colon-ensure_ascii=False-allow_nan=False-UTF8; not-JavaScript-canonical',
    'policySHA256': 'complete-parsed-owned-policy',
    'featureProfileSHA256': 'complete-policy.features-object',
    'fitSHA256': 'numericCoefficients-projection-format/input/kernel/affine/output/training',
    'vectorSHA256': 'RBF.digest CPython-json ensure_ascii=True: sorted-set-of-raw-training-feature-tuples; tuples-encode-as-JSON-arrays',
    'fittingSHA256': 'RBF.digest CPython-json ensure_ascii=True: training-vector/target/weight-triples-sorted-by-vector-weight-target',
    'proposalSHA256': 'complete-final-formation-proposal-without-envelope',
    'rawBytesSHA256': 'exact-file-or-artifact-UTF8-bytes-without-line-ending-normalization',
    'nativeSourceModelSHA256': 'unassigned; separate-reviewed-export-recomputes-existing-JavaScript-canonical-preimage'
}


def load_policy():
    raw = (ROOT / FILES[0]).read_bytes()
    if len(raw) > 32768:
        reject('POLICY_BOUND')
    policy = json.loads(raw, object_pairs_hook=AUDIT._unique)
    if digest(policy) != POLICY_SHA256:
        reject('FORMATION_POLICY_MISMATCH')
    return policy


def feature_table(policy):
    profile = policy['features']
    raw = (ROOT / profile['tablePath']).read_bytes()
    rights = (ROOT / profile['rightsPath']).read_bytes()
    if (hashlib.sha256(raw).hexdigest() != profile['tableRawSHA256']
            or hashlib.sha256(rights).hexdigest() != profile['rightsSHA256']):
        reject('IDENTITY_TABLE_OR_RIGHTS_PIN_MISMATCH')
    table = json.loads(raw, object_pairs_hook=AUDIT._unique)
    elements = profile['elements']
    if (table['rightsSHA256'] != profile['rightsSHA256']
            or table['fields'] != [{'id': 'indicator:' + name, 'unit': '1'} for name in elements]
            or table['elements'] != [{'element': name, 'values': [int(name == other) for other in elements]} for name in elements]):
        reject('IDENTITY_TABLE_SEMANTICS_MISMATCH')
    return table


def dependencies(policy, pins):
    if digest(policy) != POLICY_SHA256:
        reject('FORMATION_POLICY_MISMATCH')
    survey = NCH.load_policy()
    NCH.dependencies(survey, pins)
    prior_target = COMMON.load_policy()['target']
    if (digest(survey) != policy['surveyPolicySHA256']
            or digest(prior_target) != policy['priorFormationTargetMappingSHA256']
            or any(policy['target'][key] != prior_target[key] for key in ('field', 'method', 'unit', 'thermodynamicTreatment'))
            or policy['features']['elements'] != survey['domain']['elements']
            or policy['model']['landmarks'] != RBF.LIMITS['landmarks']):
        reject('PROCEDURE_DEPENDENCY_MISMATCH')
    feature_table(policy)
    return survey


def vector(composition, policy):
    # Identity means are atom fractions; identity maxima are element presence.
    # This is the exact existing table-feature definition, not new atomic facts.
    return tuple(float(value) for value in PANELS.feature_vector(
        composition, policy['features']['elements'], 'fractions-and-presence'))


def collect(records, policy, pins, *, expected_records=None):
    survey = dependencies(policy, pins)
    raw = {}
    def capture(record, item):
        field = policy['target']['field']
        raw[item['materialId']] = {'func': record.get('func')}
        if field in record:
            raw[item['materialId']][field] = record[field]
    population = NCH.collect(records, survey, pins, expected_records=expected_records, on_eligible=capture)
    return population, raw


def population_binding(population, policy):
    NCH.old_binding(population, NCH.load_policy())
    summary = NCH.aggregate(population, NCH.load_policy())
    expected = policy['population']
    actual = {key: summary[key] for key in ('sourceRecords', 'structurallyRejectedRecords', 'domainRecords',
                                          'domainCompositions', 'domainChemistries', 'membershipSHA256')}
    actual['compositions'] = {role: summary['partitions'][role]['compositions'] for role in ROLES}
    actual['recordsByRole'] = {role: summary['partitions'][role]['records'] for role in ROLES}
    actual['chemistries'] = {role: summary['partitions'][role]['chemistries'] for role in ROLES}
    actual['sourceFamilyProxyKeysAcrossRoles'] = summary['implementedKeyOverlaps']['source-symmetry-proxy']['keysAcrossRoles']
    actual['oldExposedCompositionsExcluded'] = summary['excludedOldExposedCompositions']
    actual['oldExposedRecordsExcluded'] = summary['excludedOldExposedRecords']
    if any(actual[key] != expected[key] for key in actual):
        reject('FROZEN_NEW_POPULATION_MISMATCH')
    return actual, summary


def source_label(record, policy):
    if record.get('func') != policy['target']['method']:
        return 'incompatible', None
    field = policy['target']['field']
    if field not in record:
        return 'missing', None
    value = record[field]
    if value is None or isinstance(value, Enum) or type(value) is str and value.strip().lower() in ('na', 'nan', 'none', 'null', 'unknown'):
        return 'unknown', None
    if type(value) not in (int, float):
        return 'malformed', None
    try:
        finite = math.isfinite(value)
    except OverflowError:
        return 'malformed', None
    if not finite:
        return 'unknown', None
    return 'valid', Fraction(value)


def composition_reference(group, raw, policy):
    if not 1 <= len(group) <= policy['bounds']['records']:
        reject('COMPOSITION_GROUP_BOUND')
    if any(row['composition'] != group[0]['composition'] or row['keys']['composition'] != group[0]['keys']['composition'] for row in group):
        reject('COMPOSITION_GROUP_INCONSISTENT')
    states, total, above = Counter(), Fraction(0), 0
    low, high = policy['model']['outputBounds']
    for item in sorted(group, key=lambda row: row['materialId']):
        state, exact = source_label(raw[item['materialId']], policy)
        states[state] += 1
        if exact is not None:
            total += exact
            above += not low <= exact <= high
            if max(abs(total.numerator).bit_length(), total.denominator.bit_length()) > policy['bounds']['rationalBits']:
                reject('TARGET_RATIONAL_WORK_BOUND')
    complete = states['valid'] == len(group)
    exact = total / len(group) if complete else None
    target = float(exact) if complete else None
    reason = None if complete else 'INCOMPLETE_COMPOSITION_SOURCE_REFERENCE'
    if complete and exact != 0 and target == 0:
        complete, target, reason = False, None, 'NONZERO_REFERENCE_BINARY64_UNDERFLOW'
    return {'id': group[0]['keys']['composition'], 'chemistry': group[0]['keys']['chemistry'],
        'sourceRecords': len(group), 'sourceLabelStates': {key: states[key] for key in ('valid', 'missing', 'unknown', 'malformed', 'incompatible')},
        'sourceReferencesOutsidePredictionBounds': above, 'complete': complete, 'target': target,
        'referenceReason': reason, 'vector': vector(group[0]['composition'], policy)}


class FormationFirstFit(NUM.GapFirstFit):
    """Own source/stages; inherit only fixed target-neutral numerical orchestration."""
    def __init__(self, population, raw, policy, pins):
        dependencies(policy, pins)
        actual, summary = population_binding(population, policy)
        prepared = population['prepared']
        if set(raw) != {row['materialId'] for row in prepared}:
            reject('RAW_MEMBERSHIP_JOIN')
        self.raw, self.policy = deepcopy(raw), deepcopy(policy)
        self.groups = PANELS.composition_groups(deepcopy(prepared))
        membership = PANELS.assign_membership(prepared, 'Pchem', NCH.load_policy())
        lookup = {row['materialId']: row['role'] for row in membership}
        self.roles = {key: lookup[group[0]['materialId']] for key, group in self.groups.items()}
        self.consumed, self.state, self.selected_fit_hash = set(), 'ready', None
        self.report = {'schema': 1, 'procedureId': policy['procedureId'], 'policySHA256': digest(policy),
            'criteriaSHA256': digest(policy['criteria']), 'targetMappingSHA256': digest(policy['target']),
            'featureProfileSHA256': digest(policy['features']), 'target': policy['target'],
            'population': actual, 'survey': summary, 'priorExposure': policy['population']['priorExposure'],
            'priorFailedCampaigns': policy['priorFailedCampaigns'], 'priorReferenceExposure': policy['priorReferenceExposure'],
            'actualPrototypeAudit': None, 'arbitraryEquivalenceAudit': None, 'nativeAdmission': False,
            'scientificAdmission': False, 'stabilityQualification': 'unknown', 'browserEquivalence': 'not-observed',
            'digestPreimages': HASH_PREIMAGES,
            'stages': {role: {'state': 'unattempted', 'potentialCompositions': sum(value == role for value in self.roles.values())} for role in ROLES}}

    def stage(self, role):
        if role in self.consumed or len(self.consumed) >= len(ROLES):
            reject('STAGE_ALREADY_CONSUMED')
        if role != ROLES[len(self.consumed)]:
            reject('STAGE_ORDER')
        if role in ('calibration', 'evaluation') and self.selected_fit_hash is None:
            reject('SELECTION_NOT_FROZEN')
        self.consumed.add(role)
        rows = [composition_reference(group, self.raw, self.policy) for key, group in sorted(self.groups.items()) if self.roles[key] == role]
        states = Counter()
        for row in rows:
            states.update(row['sourceLabelStates'])
        self.report['stages'][role].update(state='source-target-consumed-once', referenceComplete=sum(row['complete'] for row in rows),
            referenceUnknown=sum(not row['complete'] for row in rows), sourceLabelStates=dict(states),
            referenceUnknownReasons=dict(Counter(row['referenceReason'] for row in rows if row['referenceReason'])),
            sourceReferencesOutsidePredictionBounds=sum(row['sourceReferencesOutsidePredictionBounds'] for row in rows))
        return rows

    def run(self):
        # Reused code takes bounds from self.policy, preserves signed predictions,
        # does not call its gap parser/constructor and never modifies old globals.
        report, proposal = super().run()
        if proposal is not None:
            report['state'] = 'formation-proposal-engineering-checks-passed' if not report['failedCriteria'] else 'formation-proposal-engineering-checks-failed'
            proposal.update(kind='data-only-n-chalcogen-static-formation-coefficient-proposal',
                featureProfileSHA256=digest(self.policy['features']), featureDefinition=self.policy['features'],
                featureNames=[spec['id'] for spec in self.policy['features']['specs']], stabilityQualification='unknown',
                digestPreimages=HASH_PREIMAGES, nativeSourceModelSHA256=None)
            # The numerical helper's historical gap-profile fields are never
            # exported as formation feature metadata or scientific authority.
            del proposal['descriptorProfileSHA256']
            del proposal['fineAbsorberQualification']
            report['proposalSHA256'] = digest(proposal)
        return report, proposal


def proposal_envelope(report, proposal, policy):
    envelope = {key: report[key] for key in ('sourceRepository', 'sourceCommit', 'sourceRef', 'workflowRunId', 'workflowRunAttempt')}
    envelope.update(schema=1, kind='n-chalcogen-formation-data-only-proposal-envelope', state='unadopted-data-only-formation-proposal',
                    proposalSHA256=digest(proposal), proposal=proposal)
    text = json.dumps(envelope, indent=2, allow_nan=False) + '\n'
    if len(text.encode()) > policy['bounds']['proposalBytes']:
        reject('PROPOSAL_ENVELOPE_BOUND')
    return text


def main():
    report = {'schema': 1, 'task': 'n-chalcogen-prospective-formation-data-only-proposal', 'state': 'running',
        **{key: os.environ.get(env) for key, env in [('sourceRepository', 'GITHUB_REPOSITORY'), ('sourceCommit', 'GITHUB_SHA'),
            ('sourceRef', 'GITHUB_REF'), ('workflowRunId', 'GITHUB_RUN_ID'), ('workflowRunAttempt', 'GITHUB_RUN_ATTEMPT')]},
        'nativeAdmission': False, 'scientificAdmission': False, 'stabilityQualification': 'unknown', 'digestPreimages': HASH_PREIMAGES}
    controller, temporary, proposal, phase, code = None, None, None, 'owned-policy', 1
    try:
        if len(sys.argv) != 1:
            reject('NO_COMMAND_LINE_OVERRIDES')
        policy = load_policy()
        pins = json.loads((ROOT / 'data-pipeline/reviewed-pins.json').read_bytes(), object_pairs_hook=AUDIT._unique)
        dependencies(policy, pins)
        controller = owned('cd_nch_formation_fixed_source_guard', 'data-pipeline/pipeline.py')
        phase = 'hosted-environment'
        controller.assert_hosted(pins)
        if os.environ.get('HOSTED_EXECUTION_AUTHORIZED') != 'true' or os.environ.get('GITHUB_RUN_ATTEMPT') != '1':
            reject('ONE_AUTHORIZED_FIRST_ATTEMPT_REQUIRED')
        controller.source_identity(pins['source'])
        report['python'] = pins['python']
        phase = 'publisher-metadata'
        report['publisherMetadata'] = controller.verify_metadata(pins['source'], pins['bounds'])
        with tempfile.TemporaryDirectory(prefix='cd-nch-formation-') as temporary:
            archive_path = Path(temporary) / 'numeric.zip'
            phase = 'exact-source-acquisition'
            report['acquisition'] = controller.acquire(pins['source'], archive_path)
            report['retrievedAt'] = controller.utc()
            with zipfile.ZipFile(archive_path) as archive:
                entry = controller.normalization.inspect_archive(archive, pins['bounds'], pins['source']['archiveEntry'])
                with archive.open(entry) as body:
                    phase = 'frozen-population-and-eligible-target-capture'
                    population, raw = collect(controller.normalization.iter_records(body, pins['bounds']), policy, pins)
            phase = 'one-prospective-signed-formation-procedure'
            report['result'], proposal = FormationFirstFit(population, raw, policy, pins).run()
        if Path(temporary).exists():
            reject('TEMPORARY_SOURCE_CLEANUP_FAILED')
        report['state'], code = ('succeeded-data-only-formation-proposal' if proposal is not None else 'completed-no-formation-proposal'), 0
    except Exception as error:
        report['state'] = 'failed'
        report['failure'] = ({'stage': phase, 'code': error.code}
            if isinstance(error, (FormationError, NCH.SurveyError, PANELS.PanelError, SURVEY.SurveyError, AUDIT.AuditError,
                                  NUM.GapError, RBF.RbfError, RBF.RIDGE.RidgeError))
            else controller.safe_failure(error, phase) if controller else {'stage': phase, 'code': 'FIRST_PARTY_SETUP_FAILED'})
    finally:
        report['temporarySourceRemoved'] = temporary is not None and not Path(temporary).exists()
    dependencies_ = ['model-pipeline/n-chalcogen-survey.py', 'model-pipeline/n-chalcogen-survey-policy.json',
        'model-pipeline/element-identity-table.json', 'model-pipeline/element-identity-rights.txt',
        'model-pipeline/gap-pchem-first-fit.py', 'model-pipeline/gap-pchem-policy.json',
        'model-pipeline/fit-volume-pchem.py', 'model-pipeline/volume-pchem-policy.json',
        'formation-pipeline/pchem-first-fit.py', 'formation-pipeline/pchem-policy-v2.json',
        'model-pipeline/composition-descriptors.py', 'model-pipeline/rbf.py', 'model-pipeline/ridge.py',
        'model-pipeline/formation-training-policy.json', 'model-pipeline/formation-panel-policy.json',
        'model-pipeline/survey-formation-panels.py', 'model-pipeline/formation-survey-policy.json',
        'model-pipeline/survey-formation.py', 'model-pipeline/split-audit.py', 'model-pipeline/split-policy.json',
        'packages/contracts/schemas/v1/Element.schema.json', 'data-pipeline/pipeline.py',
        'data-pipeline/normalization.py', 'data-pipeline/reviewed-pins.json']
    report['sourceHashes'] = {name: hashlib.sha256((ROOT / name).read_bytes()).hexdigest() for name in FILES + dependencies_}
    destination = ROOT / 'n-chalcogen-formation-evidence'
    destination.mkdir(parents=True, exist_ok=True)
    proposal_text = None
    if proposal is not None:
        try:
            proposal_text = proposal_envelope(report, proposal, load_policy())
            report['proposalEnvelopeBytesSHA256'] = hashlib.sha256(proposal_text.encode()).hexdigest()
        except FormationError as error:
            report['state'], code = 'failed', 1
            report['failure'] = {'stage': 'bounded-proposal-envelope', 'code': error.code}
    text = json.dumps(report, indent=2, allow_nan=False) + '\n'
    if len(text.encode()) > load_policy()['bounds']['metadataBytes']:
        reject('METADATA_REPORT_BOUND')
    (destination / 'report.json').write_text(text, encoding='utf-8')
    if proposal_text is not None:
        (destination / 'proposal.json').write_text(proposal_text, encoding='utf-8')
    return code


if __name__ == '__main__':
    sys.exit(main())
