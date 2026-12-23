"""Pure label-blind sampling, pair-budget and prototype-component bookkeeping."""
import hashlib
import json
import re


ROLES = ("training", "selection", "calibration", "evaluation")
HEX256 = re.compile(r"[a-f0-9]{64}\Z")
ELEMENT = re.compile(r"[A-Z][a-z]?\Z")
CATALOG_LABEL = re.compile(
    r"(?:[A-Z](?:[1-9][0-9]*)?)+_"
    r"[a-z][PIFCR][1-9][0-9]*_"
    r"(?:[1-9]|[1-9][0-9]|1[0-9]{2}|2[0-2][0-9]|230)_"
    r"[a-z0-9]+(?:_[a-z0-9]+)*-[0-9]{3}\Z"
)


class GroupingError(ValueError):
    def __init__(self, code):
        self.code = code
        super().__init__(code)


def fail(code):
    raise GroupingError(code)


def catalog_labels(names, maximum_count=4096, maximum_length=512):
    """Keep only exact full AFLOW catalog labels; placeholders stay unknown."""
    if (type(names) not in (list, tuple) or len(names) > maximum_count
            or any(type(name) is not str or not name or len(name) > maximum_length for name in names)):
        fail("PROTOTYPE_NAMES_INVALID")
    labels = sorted({name for name in names if CATALOG_LABEL.fullmatch(name)})
    return labels or None


def canonical(value):
    return json.dumps(value, ensure_ascii=True, sort_keys=True, separators=(",", ":"), allow_nan=False).encode("ascii")


def sha256(value):
    return hashlib.sha256(value).hexdigest()


def _validate_group(group):
    if (type(group) is not dict or set(group) != {"compositionKey", "role", "composition", "recordOrdinals"}
            or type(group["compositionKey"]) is not str or not HEX256.fullmatch(group["compositionKey"])
            or group["role"] not in ROLES or type(group["composition"]) is not list
            or not group["composition"] or type(group["recordOrdinals"]) is not list
            or not group["recordOrdinals"]):
        fail("COMPOSITION_GROUP_SHAPE")
    composition = group["composition"]
    names = []
    for pair in composition:
        if (type(pair) is not list or len(pair) != 2 or type(pair[0]) is not str
                or not ELEMENT.fullmatch(pair[0]) or type(pair[1]) is not int or pair[1] <= 0):
            fail("COMPOSITION_GROUP_COMPOSITION")
        names.append(pair[0])
    if names != sorted(set(names)):
        fail("COMPOSITION_GROUP_COMPOSITION")
    ordinals = group["recordOrdinals"]
    if any(type(item) is not int or item < 0 for item in ordinals) or len(set(ordinals)) != len(ordinals):
        fail("COMPOSITION_GROUP_RECORDS")


def sample_compositions(groups, policy):
    """Rank composition units independently within frozen original roles.

    Returns internal source ordinals for the caller to hydrate from the pinned
    archive and an aggregate-only selection summary. The summary never contains
    source IDs, compositions, labels or target values.
    """
    selection = policy.get("selection", {})
    quotas = selection.get("roleQuotas")
    seed = selection.get("seed")
    max_records = selection.get("recordBound")
    if (not isinstance(quotas, dict) or set(quotas) != set(ROLES)
            or any(type(quotas[role]) is not int or quotas[role] < 1 for role in ROLES)
            or sum(quotas.values()) != selection.get("sampleSize")
            or type(seed) is not str or not re.fullmatch(r"[A-Za-z0-9:_.-]{1,128}", seed)
            or type(max_records) is not int or max_records < selection["sampleSize"]):
        fail("SAMPLE_POLICY_INVALID")
    buckets = {role: [] for role in ROLES}
    composition_keys, record_ordinals = set(), set()
    for group in groups:
        _validate_group(group)
        key = group["compositionKey"]
        if key in composition_keys or record_ordinals.intersection(group["recordOrdinals"]):
            fail("SAMPLE_POPULATION_DUPLICATE")
        composition_keys.add(key)
        record_ordinals.update(group["recordOrdinals"])
        rank = sha256(canonical([seed, group["role"], key]))
        buckets[group["role"]].append((rank, key, group))
    selected = []
    for role in ROLES:
        ranked = sorted(buckets[role], key=lambda item: (item[0], item[1]))
        if len(ranked) < quotas[role]:
            fail("SAMPLE_ROLE_QUOTA_UNAVAILABLE")
        selected.extend(item[2] for item in ranked[:quotas[role]])
    retained_records = sum(len(group["recordOrdinals"]) for group in selected)
    selected.sort(key=lambda group: (ROLES.index(group["role"]), group["compositionKey"]))
    membership = [{"compositionKey": group["compositionKey"], "role": group["role"],
                   "recordOrdinals": sorted(group["recordOrdinals"])} for group in selected]
    summary = {
        "selectedCompositions": len(selected),
        "selectedRecords": retained_records,
        "selectedCompositionQuotas": {role: quotas[role] for role in ROLES},
        "selectedCompositionCounts": {role: sum(group["role"] == role for group in selected) for role in ROLES},
        "selectedRecordCounts": {role: sum(len(group["recordOrdinals"]) for group in selected if group["role"] == role)
                                 for role in ROLES},
        "selectedMembershipSHA256": sha256(canonical(membership)),
        "seed": seed,
        "recordBound": max_records,
        "recordBoundMet": retained_records <= max_records,
        "recordsOverBound": max(0, retained_records - max_records),
    }
    return selected, summary


def plan_same_species_pairs(records, maximum_cli_calls):
    """Plan lexicographic unordered pairs inside exact-composition buckets.

    The budget counts actual AFLOW invocations; every fully checked pair needs
    both argument orders, so at most floor(budget / 2) pairs are planned.
    """
    if type(maximum_cli_calls) is not int or maximum_cli_calls < 0:
        fail("PAIR_BUDGET_INVALID")
    buckets, seen = {}, set()
    for record in records:
        if (type(record) is not dict or set(record) != {"compositionKey", "recordOrdinal"}
                or type(record["compositionKey"]) is not str or not HEX256.fullmatch(record["compositionKey"])
                or type(record["recordOrdinal"]) is not int or record["recordOrdinal"] < 0
                or record["recordOrdinal"] in seen):
            fail("PAIR_RECORD_INVALID")
        seen.add(record["recordOrdinal"])
        buckets.setdefault(record["compositionKey"], []).append(record["recordOrdinal"])
    total_pairs = sum(len(values) * (len(values) - 1) // 2 for values in buckets.values())
    max_pairs = maximum_cli_calls // 2
    planned = []
    for composition_key in sorted(buckets):
        ordinals = sorted(buckets[composition_key])
        for offset, left in enumerate(ordinals):
            for right in ordinals[offset + 1:]:
                if len(planned) >= max_pairs:
                    return {
                        "candidatePairs": total_pairs,
                        "maximumCliCalls": maximum_cli_calls,
                        "maximumFullyBidirectionalPairs": max_pairs,
                        "plannedPairs": planned,
                        "unexaminedPairs": total_pairs - len(planned),
                        "plannedCliCalls": 2 * len(planned),
                    }
                planned.append((left, right))
    return {
        "candidatePairs": total_pairs,
        "maximumCliCalls": maximum_cli_calls,
        "maximumFullyBidirectionalPairs": max_pairs,
        "plannedPairs": planned,
        "unexaminedPairs": total_pairs - len(planned),
        "plannedCliCalls": 2 * len(planned),
    }


def summarize_pair_results(plan, directional_results):
    pairs = plan.get("plannedPairs")
    if not isinstance(pairs, list) or not isinstance(directional_results, list) or len(pairs) != len(directional_results):
        fail("PAIR_RESULT_POPULATION")
    counts = {"bothPositive": 0, "bothNegative": 0, "asymmetric": 0,
              "oneDirectionOnly": 0, "unknownBothDirections": 0}
    for result in directional_results:
        if (type(result) is not list or len(result) != 2
                or any(value is not None and type(value) is not bool for value in result)):
            fail("PAIR_RESULT_SHAPE")
        first, second = result
        if first is True and second is True:
            counts["bothPositive"] += 1
        elif first is False and second is False:
            counts["bothNegative"] += 1
        elif first is not None and second is not None:
            counts["asymmetric"] += 1
        elif first is not None or second is not None:
            counts["oneDirectionOnly"] += 1
        else:
            counts["unknownBothDirections"] += 1
    counts["plannedPairs"] = len(pairs)
    counts["unexaminedPairs"] = plan["unexaminedPairs"]
    counts["candidatePairs"] = plan["candidatePairs"]
    counts["plannedCliCalls"] = plan["plannedCliCalls"]
    counts["unknownOrUnexaminedPairs"] = (counts["asymmetric"] + counts["oneDirectionOnly"]
                                             + counts["unknownBothDirections"] + counts["unexaminedPairs"])
    counts["complete"] = counts["unknownOrUnexaminedPairs"] == 0
    return counts


def summarize_resolution(groups, labels_by_ordinal):
    """Count full/partial/unknown resolution by original chemistry role."""
    result = {role: {"selectedCompositions": 0, "selectedRecords": 0,
                     "fullyResolvedCompositions": 0, "fullyResolvedRecords": 0,
                     "partiallyResolvedCompositions": 0, "partiallyResolvedRecords": 0,
                     "unknownCompositions": 0, "unknownRecords": 0,
                     "resolvedRecordCalls": 0, "unresolvedRecordCalls": 0,
                     "partiallyResolvedResolvedRecordCalls": 0,
                     "partiallyResolvedUnresolvedRecordCalls": 0,
                     "multipleLabelRecords": 0} for role in ROLES}
    seen = set()
    for group in groups:
        _validate_group(group)
        role = group["role"]
        ordinals = group["recordOrdinals"]
        if any(ordinal in seen for ordinal in ordinals):
            fail("RESOLUTION_RECORD_DUPLICATE")
        seen.update(ordinals)
        values = []
        for ordinal in ordinals:
            labels = labels_by_ordinal.get(ordinal)
            if labels is not None:
                if (type(labels) is not list or not labels
                        or any(type(label) is not str or not label or len(label) > 512 for label in labels)
                        or len(set(labels)) != len(labels)):
                    fail("PROTOTYPE_LABELS_INVALID")
            values.append(labels)
        resolved_count = sum(value is not None for value in values)
        state = "fullyResolved" if resolved_count == len(values) else "partiallyResolved" if resolved_count else "unknown"
        counts = result[role]
        counts["selectedCompositions"] += 1
        counts["selectedRecords"] += len(ordinals)
        counts[state + "Compositions"] += 1
        counts[state + "Records"] += len(ordinals)
        counts["resolvedRecordCalls"] += resolved_count
        counts["unresolvedRecordCalls"] += len(ordinals) - resolved_count
        if state == "partiallyResolved":
            counts["partiallyResolvedResolvedRecordCalls"] += resolved_count
            counts["partiallyResolvedUnresolvedRecordCalls"] += len(ordinals) - resolved_count
        counts["multipleLabelRecords"] += sum(value is not None and len(value) > 1 for value in values)
    return result


class _Components:
    def __init__(self, keys):
        self.parent = {key: key for key in keys}

    def root(self, key):
        while self.parent[key] != key:
            self.parent[key] = self.parent[self.parent[key]]
            key = self.parent[key]
        return key

    def join(self, left, right):
        left, right = self.root(left), self.root(right)
        if left != right:
            first, second = sorted((left, right))
            self.parent[second] = first


def prototype_components(groups, labels_by_ordinal, assign_role):
    """Merge shared positive labels first, then quarantine unknown bridges.

    The callback must be the existing frozen axis_partition helper configured
    with the predeclared prototype seed and widths. Unknown compositions remain
    in denominators and are never assigned to a prototype role.
    """
    if not callable(assign_role):
        fail("PROTOTYPE_ROLE_ASSIGNER_INVALID")
    by_key, label_to_compositions, seen_ordinals = {}, {}, set()
    for group in groups:
        _validate_group(group)
        key = group["compositionKey"]
        if key in by_key or any(ordinal in seen_ordinals for ordinal in group["recordOrdinals"]):
            fail("PROTOTYPE_GROUP_DUPLICATE")
        seen_ordinals.update(group["recordOrdinals"])
        by_key[key] = group
        for ordinal in group["recordOrdinals"]:
            labels = labels_by_ordinal.get(ordinal)
            if labels is None:
                continue
            if (type(labels) is not list or not labels
                    or any(type(label) is not str or not label or len(label) > 512 for label in labels)
                    or len(set(labels)) != len(labels)):
                fail("PROTOTYPE_LABELS_INVALID")
            for label in labels:
                label_to_compositions.setdefault(label, set()).add(key)
    components = _Components(by_key)
    # Do not remove unresolved compositions before union: a partially resolved
    # composition can be a positive-label bridge into a component that is then
    # correctly quarantined as unknown.
    for keys in label_to_compositions.values():
        ordered = sorted(keys)
        for other in ordered[1:]:
            components.join(ordered[0], other)
    merged = {}
    for key, group in by_key.items():
        merged.setdefault(components.root(key), []).append(group)
    role_counts = {role: {"components": 0, "compositions": 0, "records": 0} for role in ROLES}
    role_counts["unknown"] = {"components": 0, "compositions": 0, "records": 0}
    original_role_matrix = {role: {target: {"compositions": 0, "records": 0} for target in (*ROLES, "unknown")}
                            for role in ROLES}
    membership_rows, component_sizes = [], []
    spanning_original_roles = 0
    record_role = {}
    for root in sorted(merged):
        members = merged[root]
        composition_keys = sorted(group["compositionKey"] for group in members)
        labels = sorted({label for group in members for ordinal in group["recordOrdinals"]
                         for label in (labels_by_ordinal.get(ordinal) or [])})
        unresolved = any(labels_by_ordinal.get(ordinal) is None
                         for group in members for ordinal in group["recordOrdinals"])
        component_hash = sha256(canonical({"compositionKeys": composition_keys, "prototypeLabels": labels}))
        role = None if unresolved else assign_role(component_hash)
        if role is not None and role not in ROLES:
            fail("PROTOTYPE_ROLE_INVALID")
        role_name = role if role is not None else "unknown"
        records_count = sum(len(group["recordOrdinals"]) for group in members)
        role_counts[role_name]["components"] += 1
        role_counts[role_name]["compositions"] += len(members)
        role_counts[role_name]["records"] += records_count
        original_roles = {group["role"] for group in members}
        if len(original_roles) > 1:
            spanning_original_roles += 1
        for group in members:
            for ordinal in group["recordOrdinals"]:
                record_role[ordinal] = role_name
            original_role_matrix[group["role"]][role_name]["compositions"] += 1
            original_role_matrix[group["role"]][role_name]["records"] += len(group["recordOrdinals"])
        membership_rows.append({"componentSHA256": component_hash, "prototypeRole": role_name,
                                "compositionCount": len(members), "recordCount": records_count})
        component_sizes.append((len(members), records_count))
    summary = {
        "state": "complete" if role_counts["unknown"]["compositions"] == 0 else "incomplete-unknown",
        "fullyResolved": role_counts["unknown"]["compositions"] == 0,
        "allUnknown": role_counts["unknown"]["compositions"] == sum(role_counts[role]["compositions"] for role in ROLES) + role_counts["unknown"]["compositions"],
        "components": sum(count["components"] for count in role_counts.values()),
        "componentsSpanningOriginalChemistryRoles": spanning_original_roles,
        "roleCounts": role_counts,
        "originalChemistryRoleToPrototypeRole": original_role_matrix,
        "membershipSHA256": sha256(canonical(sorted(membership_rows, key=lambda row: row["componentSHA256"]))),
        "maximumComponentCompositions": max((item[0] for item in component_sizes), default=0),
        "maximumComponentRecords": max((item[1] for item in component_sizes), default=0),
        "scientificAdmission": False,
    }
    return summary, record_role


def original_role_count_bound(component_summary, minimum_compositions):
    """Necessary count bound only, retaining original roles and unknown components.

    A component spanning original roles cannot be assigned safely from the
    aggregate matrix alone. Fail closed rather than count it as eligible.
    """
    if (set(minimum_compositions) != set(ROLES)
            or any(type(n) is not int or n < 0 for n in minimum_compositions.values())
            or component_summary.get("componentsSpanningOriginalChemistryRoles") != 0):
        fail("ORIGINAL_ROLE_BOUND_UNAVAILABLE")
    matrix = component_summary.get("originalChemistryRoleToPrototypeRole")
    counts = component_summary.get("roleCounts")
    columns = (*ROLES, "unknown")
    if type(matrix) is not dict or set(matrix) != set(ROLES) or type(counts) is not dict or set(counts) != set(columns):
        fail("ORIGINAL_ROLE_BOUND_SHAPE")
    by_role = {}
    for role in ROLES:
        row = matrix[role]
        if type(row) is not dict or set(row) != set(columns):
            fail("ORIGINAL_ROLE_BOUND_SHAPE")
        for item in row.values():
            if (type(item) is not dict or set(item) != {"compositions", "records"}
                    or any(type(n) is not int or n < 0 for n in item.values())):
                fail("ORIGINAL_ROLE_BOUND_SHAPE")
        known = sum(row[c]["compositions"] for c in ROLES)
        unknown = row["unknown"]["compositions"]
        by_role[role] = {"selectedCompositions": known + unknown,
                         "resolvedComponentCompositions": known,
                         "unknownComponentCompositions": unknown,
                         "minimumCompositions": minimum_compositions[role],
                         "countShortfall": max(0, minimum_compositions[role] - known)}
    for column in columns:
        if (type(counts[column]) is not dict
                or any(sum(matrix[r][column][field] for r in ROLES) != counts[column].get(field)
                       for field in ("compositions", "records"))):
            fail("ORIGINAL_ROLE_BOUND_TOTAL")
    return {"byOriginalRole": by_role,
            "necessaryCountBoundMet": all(v["countShortfall"] == 0 for v in by_role.values()),
            "structuralEligibilityEstablished": False, "fitAuthorized": False,
            "scope": "Current catalog-component resolution only; original roles retained. "
                     "Unknown components are not eligible. Direct duplicate and prototype checks remain required."}
