"""Prospective structural split bookkeeping. No targets or solver execution."""
from collections import Counter, defaultdict
from itertools import combinations
from math import gcd


def anonymous_signature(composition):
    """Reduced multiplicities, invariant under species bijection and supercells."""
    counts = [n for _, n in composition]
    if (not counts or len({e for e, _ in composition}) != len(counts)
            or any(type(n) is not int or n <= 0 for n in counts)):
        raise ValueError("ANONYMOUS_COMPOSITION")
    divisor = counts[0]
    for n in counts[1:]:
        divisor = gcd(divisor, n)
    return tuple(sorted(n // divisor for n in counts))


def anonymous_plan(groups, maximum_calls):
    if type(maximum_calls) is not int or maximum_calls < 0 or maximum_calls % 2:
        raise ValueError("ANONYMOUS_CALL_BUDGET")
    ordered = sorted(groups, key=lambda g: g["compositionKey"])
    keys, ordinals = set(), set()
    for group in ordered:
        key, rows = group["compositionKey"], group["recordOrdinals"]
        if key in keys or not rows or len(set(rows)) != len(rows) or ordinals.intersection(rows):
            raise ValueError("ANONYMOUS_POPULATION_DUPLICATE")
        keys.add(key)
        ordinals.update(rows)
    all_pairs = (len(ordinals) ** 2 - sum(len(g["recordOrdinals"]) ** 2 for g in ordered)) // 2
    buckets = defaultdict(list)
    for group in ordered:
        buckets[anonymous_signature(group["composition"])].append(group)
    candidates, cross_degree = 0, {}
    for bucket in buckets.values():
        n = sum(len(g["recordOrdinals"]) for g in bucket)
        role_sizes = Counter()
        for g in bucket:
            role_sizes[g["role"]] += len(g["recordOrdinals"])
        candidates += (n*n - sum(len(g["recordOrdinals"])**2 for g in bucket)) // 2
        for g in bucket:
            for i in g["recordOrdinals"]:
                cross_degree[i] = n - role_sizes[g["role"]]
    pairs, limit = [], maximum_calls // 2
    # Compare cross-role candidates first, then within-role candidates. The
    # latter still inform grouping but cannot by themselves leak across roles.
    for cross_role in (True, False):
        for signature in sorted(buckets):
            for left, right in combinations(buckets[signature], 2):
                if (left["role"] != right["role"]) != cross_role:
                    continue
                for a in sorted(left["recordOrdinals"]):
                    for b in sorted(right["recordOrdinals"]):
                        if len(pairs) == limit:
                            return {"candidatePairs": candidates, "signatureExcludedPairs": all_pairs-candidates,
                                    "crossRoleDegree": cross_degree, "pairs": pairs,
                                    "unexaminedPairs": candidates-len(pairs)}
                        pairs.append((a, b))
    return {"candidatePairs": candidates, "signatureExcludedPairs": all_pairs-candidates,
            "crossRoleDegree": cross_degree, "pairs": pairs, "unexaminedPairs": 0}


def optimistic_retained_counts(groups, plan):
    """Upper bound after quarantining unplanned cross-role comparisons.

    This is not an observed structural result. Even perfect planned comparisons
    cannot rescue a composition with an unplanned cross-role endpoint.
    """
    owner = {i: g for g in groups for i in g["recordOrdinals"]}
    if set(owner) != set(plan["crossRoleDegree"]):
        raise ValueError("ANONYMOUS_PREFLIGHT_JOIN")
    planned_cross = Counter()
    for a, b in plan["pairs"]:
        if a not in owner or b not in owner or owner[a] is owner[b]:
            raise ValueError("ANONYMOUS_PREFLIGHT_PAIR")
        if owner[a]["role"] != owner[b]["role"]:
            planned_cross[a] += 1
            planned_cross[b] += 1
    if any(planned_cross[i] > degree for i, degree in plan["crossRoleDegree"].items()):
        raise ValueError("ANONYMOUS_PREFLIGHT_DEGREE")
    return Counter(g["role"] for g in groups
        if all(planned_cross[i] == plan["crossRoleDegree"][i] for i in g["recordOrdinals"]))


def freeze(groups, prepared, labels, anonymous, same_species, core, policy):
    """Keep original roles; quarantine conflicting or unresolved components.

    Anonymous results must cover the entire predeclared cross-composition plan.
    Same-composition variants are indivisible regardless of pair outcomes.
    """
    by_key = {g["compositionKey"]: g for g in groups}
    if len(by_key) != len(groups):
        raise ValueError("DUPLICATE_COMPOSITION")
    owner = {i: g["compositionKey"] for g in groups for i in g["recordOrdinals"]}
    if len(owner) != sum(len(g["recordOrdinals"]) for g in groups) or set(owner) != set(prepared):
        raise ValueError("STRUCTURAL_JOIN")
    components = core._Components(by_key)
    shared = {}
    for ordinal, key in sorted(owner.items()):
        row = prepared[ordinal]
        for axis in ("chemistry", "source-symmetry-proxy", "source-geometry-fingerprint", "near-duplicate-proxy"):
            token = (axis, row["keys"][axis])
            if token in shared:
                components.join(key, shared[token])
            else:
                shared[token] = key
        for label in labels.get(ordinal) or []:
            token = ("aflow-exact-prototype", label)
            if token in shared:
                components.join(key, shared[token])
            else:
                shared[token] = key
    if len(anonymous["pairs"]) != len(anonymous["results"]):
        raise ValueError("ANONYMOUS_RESULT_POPULATION")
    pair_counts, resolved_cross = Counter(), Counter()
    for (a, b), result in zip(anonymous["pairs"], anonymous["results"]):
        if a not in owner or b not in owner or owner[a] == owner[b] or len(result) != 2:
            raise ValueError("ANONYMOUS_RESULT_JOIN")
        x, y = result
        if any(v is not None and type(v) is not bool for v in result):
            raise ValueError("ANONYMOUS_RESULT_TYPE")
        if by_key[owner[a]]["role"] != by_key[owner[b]]["role"] and x is not None and x == y:
            resolved_cross[a] += 1
            resolved_cross[b] += 1
        if x is True and y is True:
            pair_counts["bothPositive"] += 1
            components.join(owner[a], owner[b])
        elif x is False and y is False:
            pair_counts["bothNegative"] += 1
        elif x is not None and y is not None:
            pair_counts["asymmetric"] += 1
        else:
            pair_counts["unknown"] += 1
    pair_counts["unexamined"] = anonymous["unexaminedPairs"]
    if sum(pair_counts.values()) != anonymous["candidatePairs"]:
        raise ValueError("ANONYMOUS_RESULT_CONSERVATION")
    # Unknown cross-role relations quarantine both endpoints, including any
    # components joined through positive observations. Unexamined within-role
    # relations remain reported; they do not establish equivalence.
    complete_anonymous = not any(pair_counts[k] for k in ("asymmetric", "unknown", "unexamined"))
    complete_same = same_species["complete"]
    merged = defaultdict(list)
    for key, group in by_key.items():
        merged[components.root(key)].append(group)
    rows, counts, reasons = [], Counter(), Counter()
    for members in merged.values():
        roles = {g["role"] for g in members}
        unresolved = any(not labels.get(i) for g in members for i in g["recordOrdinals"])
        unresolved_cross = any(anonymous["crossRoleDegree"][i] != resolved_cross[i]
                               for g in members for i in g["recordOrdinals"])
        reason = ("unresolved-prototype" if unresolved else "cross-original-role" if len(roles) != 1
                  else "unresolved-cross-role-anonymous" if unresolved_cross else None)
        for g in members:
            role = None if reason else g["role"]
            counts[role or "quarantined"] += 1
            if reason:
                reasons[reason] += 1
            rows.append({"compositionKey": g["compositionKey"], "originalRole": g["role"],
                         "role": role, "reason": reason, "component": components.root(g["compositionKey"]),
                         "recordOrdinals": sorted(g["recordOrdinals"])})
    rows.sort(key=lambda r: r["compositionKey"])
    minimum = policy["minimumCompositions"]
    sufficient = all(counts[role] >= value for role, value in minimum.items())
    summary = {"compositionCounts": dict(counts), "quarantineReasons": dict(reasons),
               "anonymousPairCounts": dict(pair_counts), "anonymousCandidatePairs": anonymous["candidatePairs"],
               "signatureExcludedPairs": anonymous["signatureExcludedPairs"],
               "anonymousComplete": complete_anonymous, "sameSpeciesComplete": complete_same,
               "retainedCrossRoleAuditComplete": True,
               "minimumCountsMet": sufficient, "fitEligible": sufficient and complete_same,
               "membershipSHA256": core.sha256(core.canonical(rows))}
    return rows, summary
