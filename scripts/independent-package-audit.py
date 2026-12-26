#!/usr/bin/env python3
"""Read-only, stdlib-only audit of Crystal research-package JSON or ZIP files.

This parses package bytes independently of the producer. It reports integrity,
declared omissions, ZIP membership, and package-vs-embedded-native dependency
coverage. It never extracts files, imports package code, follows references, or
grants rights/replay/scientific authority.
"""
from __future__ import annotations

import argparse
import hashlib
import io
import json
import re
import zipfile
from pathlib import Path

MAX_PACKAGE = 2_097_152
MAX_ZIP = 4 * 1024 * 1024
MAX_EXPANDED = 4 * 1024 * 1024
MAX_MEMBERS = 257
SECRET_KEYS = {"password", "passwd", "access_token", "refresh_token", "client_secret", "private_key", "authorization"}
UNAVAILABLE_REASONS = {"not-retained", "not-accessible", "rights-unresolved", "not-redistributable", "unsupported-format", "redacted"}
IDENTIFIER = re.compile(r"^[A-Za-z0-9][A-Za-z0-9:_.@/-]{0,159}$")
DIGEST = re.compile(r"^[a-f0-9]{64}$")


def js_number(value: int | float) -> str:
    """Serialize a JSON number in the same notation ranges as JSON.stringify."""
    number = float(value)
    if number == 0:
        return "0"
    if not (number == number and abs(number) != float("inf")):
        raise ValueError("validation: non-finite-number")
    negative = number < 0
    raw = repr(abs(number)).lower()
    if "e" in raw:
        mantissa, exp_text = raw.split("e", 1)
        exponent = int(exp_text)
    else:
        mantissa, exponent = raw, 0
    if "." in mantissa:
        before, after = mantissa.split(".", 1)
    else:
        before, after = mantissa, ""
    digits = before + after
    position = len(before) + exponent
    while len(digits) > 1 and digits[0] == "0":
        digits = digits[1:]
        position -= 1
    while len(digits) > 1 and digits[-1] == "0":
        digits = digits[:-1]
    magnitude = abs(number)
    if 1e-6 <= magnitude < 1e21:
        if position <= 0:
            body = "0." + "0" * (-position) + digits
        elif position >= len(digits):
            body = digits + "0" * (position - len(digits))
        else:
            body = digits[:position] + "." + digits[position:]
    else:
        power = position - 1
        body = digits[0] + (("." + digits[1:]) if len(digits) > 1 else "")
        body += "e" + ("+" if power >= 0 else "-") + str(abs(power))
    return ("-" if negative else "") + body


def canonical(value: object) -> str:
    # Matches JavaScript Stringify's well-formed UTF-16 string serialization.
    def quote(text: str) -> str:
        out = ['"']
        i = 0
        while i < len(text):
            code = ord(text[i])
            if 0xD800 <= code <= 0xDBFF and i + 1 < len(text) and 0xDC00 <= ord(text[i + 1]) <= 0xDFFF:
                low = ord(text[i + 1])
                out.append(chr(0x10000 + ((code - 0xD800) << 10) + low - 0xDC00))
                i += 2
                continue
            if code == 0x22:
                out.append('\\"')
            elif code == 0x5C:
                out.append('\\\\')
            elif code == 0x08:
                out.append('\\b')
            elif code == 0x09:
                out.append('\\t')
            elif code == 0x0A:
                out.append('\\n')
            elif code == 0x0C:
                out.append('\\f')
            elif code == 0x0D:
                out.append('\\r')
            elif code < 0x20 or 0xD800 <= code <= 0xDFFF:
                out.append(f"\\u{code:04x}")
            else:
                out.append(text[i])
            i += 1
        out.append('"')
        return "".join(out)

    # JS Array.sort compares UTF-16 code units; Python compares code points.
    if isinstance(value, dict):
        if not all(isinstance(key, str) for key in value):
            raise ValueError("validation: non-string-key")
        keys = sorted(value, key=lambda key: key.encode("utf-16-be", "surrogatepass"))
        return "{" + ",".join(quote(k) + ":" + canonical(value[k]) for k in keys) + "}"
    if isinstance(value, list):
        return "[" + ",".join(canonical(item) for item in value) + "]"
    if isinstance(value, bool) or value is None:
        return json.dumps(value, separators=(",", ":"))
    if isinstance(value, str):
        return quote(value)
    if isinstance(value, (int, float)):
        return js_number(value)
    raise ValueError("validation: non-json-value")


def digest_text(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def read_json_bytes(data: bytes, limit: int) -> object:
    if len(data) > limit:
        raise ValueError("resource-limit: json-bytes")
    text = data.decode("utf-8", errors="strict")
    def unique_object(pairs):
        result = {}
        for key, value in pairs:
            if key in result:
                raise ValueError("validation: duplicate-json-key")
            result[key] = value
        return result
    return json.loads(text, object_pairs_hook=unique_object,
                      parse_constant=lambda _: (_ for _ in ()).throw(ValueError("invalid-number")))


def safe_zip(path: Path) -> tuple[dict, dict[str, bytes]]:
    raw_archive = path.read_bytes()
    if len(raw_archive) > MAX_ZIP:
        raise ValueError("resource-limit: archive-bytes")
    if len(raw_archive) < 22 or raw_archive[-22:-18] != b"PK\x05\x06" or raw_archive[-2:] != b"\x00\x00":
        raise ValueError("validation: unsupported-zip-ending")
    with zipfile.ZipFile(io.BytesIO(raw_archive), "r") as archive:
        infos = archive.infolist()
        if not 1 <= len(infos) <= MAX_MEMBERS:
            raise ValueError("resource-limit: zip-members")
        if archive.comment:
            raise ValueError("validation: unsupported-zip-comment")
        members: dict[str, bytes] = {}
        total = 0
        local_end = 0
        central_size = 0
        for item in infos:
            name = item.filename
            parts = name.split("/")
            if (name in members or "\\" in name or name.startswith("/") or
                    not name.isascii() or any(part in ("", ".", "..") for part in parts) or item.is_dir()):
                raise ValueError("validation: unsafe-or-duplicate-member")
            if (item.compress_type != zipfile.ZIP_STORED or item.flag_bits != 0x800 or item.external_attr != 0 or
                    item.extra or item.comment or item.file_size != item.compress_size):
                raise ValueError("validation: unsupported-zip-member-declaration")
            encoded_name = name.encode("utf-8")
            offset = item.header_offset
            if (offset != local_end or offset + 30 > len(raw_archive) or raw_archive[offset:offset + 4] != b"PK\x03\x04" or
                    raw_archive[offset + 26:offset + 28] != len(encoded_name).to_bytes(2, "little") or
                    raw_archive[offset + 28:offset + 30] != b"\x00\x00" or
                    raw_archive[offset + 30:offset + 30 + len(encoded_name)] != encoded_name):
                raise ValueError("validation: unsupported-zip-local-layout")
            local_end = offset + 30 + len(encoded_name) + item.file_size
            central_size += 46 + len(encoded_name)
            total += item.file_size
            if total > MAX_EXPANDED or item.file_size > MAX_EXPANDED:
                raise ValueError("resource-limit: expanded-bytes")
            members[name] = archive.read(item)  # read only; no extraction
        if local_end != archive.start_dir or archive.start_dir + central_size != len(raw_archive) - 22:
            raise ValueError("validation: unsupported-zip-layout")
    raw = members.get("manifest.json")
    if raw is None:
        raise ValueError("validation: missing-manifest")
    envelope = read_json_bytes(raw, MAX_EXPANDED)
    if (not isinstance(envelope, dict) or set(envelope) != {"schema", "format", "version", "package", "payloads", "integrity"} or
            envelope.get("schema") != 1 or envelope.get("format") != "crystal-research-package-zip" or envelope.get("version") != 1):
        raise ValueError("validation: zip-envelope")
    if canonical(envelope).encode("utf-8") != raw:
        raise ValueError("validation: noncanonical-zip-envelope")
    return envelope, members


def package_from_zip(envelope: dict, members: dict[str, bytes]) -> tuple[dict, list[str]]:
    package = envelope.get("package")
    payload_rows = envelope.get("payloads")
    if not isinstance(package, dict) or not isinstance(package.get("entries"), list) or not isinstance(payload_rows, list):
        raise ValueError("validation: zip-package")
    by_id = {}
    for index, row in enumerate(payload_rows):
        expected_fields = {"entryId", "path", "bytes", "sha256"}
        if (not isinstance(row, dict) or set(row) != expected_fields or not isinstance(row.get("entryId"), str) or
                row["entryId"] in by_id or row.get("path") != f"payloads/entry-{index:04d}.json" or
                not isinstance(row.get("bytes"), int) or isinstance(row.get("bytes"), bool) or row["bytes"] < 0 or
                not isinstance(row.get("sha256"), str) or not DIGEST.fullmatch(row["sha256"])):
            raise ValueError("validation: payload-descriptor")
        by_id[row["entryId"]] = row
    expected = {"manifest.json"}
    expanded_entries = []
    for entry in package["entries"]:
        if not isinstance(entry, dict) or "data" in entry:
            raise ValueError("validation: zip-entry-shape")
        if entry.get("availability") != "included":
            expanded_entries.append(dict(entry))
            continue
        descriptor = by_id.get(entry.get("id"))
        if not isinstance(descriptor, dict):
            raise ValueError("integrity: missing-payload-descriptor")
        member = descriptor.get("path")
        if not isinstance(member, str) or member in expected or member not in members:
            raise ValueError("integrity: payload-member")
        expected.add(member)
        payload_bytes = members[member]
        if descriptor.get("bytes") != len(payload_bytes) or descriptor.get("sha256") != hashlib.sha256(payload_bytes).hexdigest():
            raise ValueError("integrity: payload-descriptor")
        payload = read_json_bytes(payload_bytes, MAX_EXPANDED)
        if canonical(payload).encode("utf-8") != payload_bytes:
            raise ValueError("integrity: noncanonical-payload")
        row = dict(entry)
        row["data"] = payload
        expanded_entries.append(row)
    if set(members) != expected:
        raise ValueError("integrity: extra-or-omitted-zip-members")
    if set(by_id) != {e.get("id") for e in package["entries"] if isinstance(e, dict) and e.get("availability") == "included"}:
        raise ValueError("integrity: payload-coverage")
    result = dict(package)
    result["entries"] = expanded_entries
    return result, ["zip-member-set", "zip-payload-descriptors", "zip-payload-canonical-bytes"]


def verify_integrity(pkg: dict) -> list[str]:
    required_keys = {"schema", "format", "packageVersion", "packageId", "createdAt", "producer", "completeness",
                     "replayCompatibility", "entries", "dependencies", "integrity"}
    allowed_keys = required_keys | {"formatCapability"}
    if not required_keys.issubset(pkg) or set(pkg) - allowed_keys:
        raise ValueError("validation: unsupported-package-fields")
    if pkg.get("format") != "crystal-research-package" or pkg.get("schema") != 1 or pkg.get("packageVersion") != 1:
        raise ValueError("validation: package-format")
    if not isinstance(pkg.get("packageId"), str) or not IDENTIFIER.fullmatch(pkg["packageId"]):
        raise ValueError("validation: package-identity")
    if not isinstance(pkg.get("createdAt"), str) or not pkg["createdAt"] or len(pkg["createdAt"]) > 64:
        raise ValueError("validation: package-created-at")
    if "formatCapability" in pkg and pkg["formatCapability"] != "unavailable-reason:not-redistributable@1":
        raise ValueError("validation: unsupported-format-capability")
    entries = pkg.get("entries")
    deps = pkg.get("dependencies")
    integrity = pkg.get("integrity")
    if not isinstance(entries, list) or not isinstance(deps, list) or not isinstance(integrity, dict):
        raise ValueError("validation: package-shape")
    producer = pkg.get("producer")
    completeness = pkg.get("completeness")
    replay = pkg.get("replayCompatibility")
    if (not isinstance(producer, dict) or set(producer) != {"id", "version"} or
            not isinstance(producer.get("id"), str) or not IDENTIFIER.fullmatch(producer["id"]) or
            not isinstance(producer.get("version"), str) or not producer["version"] or len(producer["version"]) > 200):
        raise ValueError("validation: producer-declaration")
    if (not isinstance(completeness, dict) or set(completeness) != {"requestedState", "state", "dependencyInventory", "reasons"} or
            completeness.get("requestedState") not in ("complete", "incomplete", "abstained") or
            completeness.get("state") not in ("complete", "incomplete", "abstained") or
            completeness.get("dependencyInventory") not in ("complete", "incomplete", "unknown") or
            not isinstance(completeness.get("reasons"), list) or any(not isinstance(x, str) or not re.fullmatch(r"[A-Z][A-Z0-9_]{0,63}", x) for x in completeness["reasons"])):
        raise ValueError("validation: completeness-declaration")
    if (not isinstance(replay, dict) or set(replay) != {"state", "runtime", "blockers"} or
            replay.get("state") not in ("not-assessed", "requires-dependencies", "declared-compatible") or
            not isinstance(replay.get("blockers"), list) or any(not isinstance(x, str) or not re.fullmatch(r"[A-Z][A-Z0-9_]{0,63}", x) for x in replay["blockers"])):
        raise ValueError("validation: replay-declaration")
    if not isinstance(integrity.get("sha256"), str) or not DIGEST.fullmatch(integrity["sha256"]) or not isinstance(integrity.get("bytes"), int) or isinstance(integrity.get("bytes"), bool) or integrity["bytes"] < 0:
        raise ValueError("validation: manifest-integrity-fields")
    if not 3 <= len(entries) <= 256 or len(deps) > 256:
        raise ValueError("resource-limit: package-collections")
    seen_ids, seen_paths = set(), set()
    required_kinds = {"source": 0, "inputs": 0, "events": 0}
    entry_by_id = {}
    checks = []
    for entry in entries:
        if not isinstance(entry, dict):
            raise ValueError("validation: entry-shape")
        eid, path = entry.get("id"), entry.get("path")
        kind, status = entry.get("kind"), entry.get("availability")
        if kind not in ("source", "inputs", "events", "artifact-data", "evidence", "dependency") or status not in ("included", "reference-only", "unavailable"):
            raise ValueError("validation: entry-declaration")
        if not isinstance(eid, str) or not IDENTIFIER.fullmatch(eid) or not isinstance(path, str) or eid in seen_ids or path in seen_paths:
            raise ValueError("validation: duplicate-or-invalid-entry")
        if path.startswith("/") or "\\" in path or ":" in path or "%" in path or "\0" in path or not path.isascii() or any(p in ("", ".", "..") for p in path.split("/")):
            raise ValueError("validation: entry-path")
        expected = {"id", "kind", "path", "required", "availability", "sha256", "bytes"}
        if kind == "dependency": expected.add("dependencyKind")
        if status == "included": expected.add("data")
        elif status == "reference-only": expected.add("reference")
        else: expected.add("unavailableReason")
        if set(entry) != expected or not isinstance(entry.get("required"), bool):
            raise ValueError("validation: unsupported-entry-fields")
        if kind == "dependency":
            if entry.get("dependencyKind") not in ("data", "model", "license") or status != "included":
                raise ValueError("validation: dependency-entry-declaration")
        if kind in required_kinds:
            required_kinds[kind] += 1
            if not entry["required"]: raise ValueError("validation: required-entry-flag")
        seen_ids.add(eid); seen_paths.add(path)
        if status == "included":
            text = canonical(entry.get("data"))
            if not isinstance(entry.get("bytes"), int) or isinstance(entry.get("bytes"), bool) or entry["bytes"] < 0 or not isinstance(entry.get("sha256"), str) or not DIGEST.fullmatch(entry["sha256"]) or entry.get("sha256") != digest_text(text) or entry.get("bytes") != len(text.encode("utf-8")):
                raise ValueError("integrity: included-entry")
        elif status == "reference-only":
            ref = entry.get("reference")
            if (kind == "dependency" or not isinstance(ref, dict) or set(ref) != {"dependencyKind", "id", "version", "sha256", "bytes"} or
                    ref.get("dependencyKind") not in ("data", "model", "license") or not isinstance(ref.get("id"), str) or not IDENTIFIER.fullmatch(ref["id"]) or
                    not isinstance(ref.get("version"), str) or not ref["version"] or not isinstance(ref.get("sha256"), str) or not DIGEST.fullmatch(ref["sha256"]) or
                    not isinstance(ref.get("bytes"), int) or isinstance(ref.get("bytes"), bool) or ref["bytes"] < 0 or
                    entry.get("sha256") != ref.get("sha256") or entry.get("bytes") != ref.get("bytes")):
                raise ValueError("validation: reference-entry")
        else:
            if entry.get("sha256") is not None or entry.get("bytes") is not None or entry.get("unavailableReason") not in UNAVAILABLE_REASONS:
                raise ValueError("validation: unavailable-entry")
        entry_by_id[eid] = entry
    if required_kinds != {"source": 1, "inputs": 1, "events": 1}:
        raise ValueError("validation: required-entry-count")
    checks.append("entry-schema-and-omissions")
    body = dict(pkg); del body["integrity"]
    body_text = canonical(body)
    if integrity.get("bytes") != len(body_text.encode("utf-8")) or integrity.get("sha256") != digest_text(body_text):
        raise ValueError("integrity: package-manifest")
    checks.append("package-manifest-hash")
    dep_keys = set()
    for dep in deps:
        if not isinstance(dep, dict) or dep.get("kind") not in ("data", "model", "license") or dep.get("availability") not in ("included", "reference-only", "unavailable"):
            raise ValueError("validation: dependency-shape")
        status = dep["availability"]
        expected = {"kind", "id", "version", "availability", "sha256", "bytes"}
        if status == "included": expected.add("entryId")
        if status == "unavailable": expected.add("unavailableReason")
        if dep["kind"] == "license":
            expected.add("rightsStatus")
            if dep.get("rightsStatus") == "evidence-recorded": expected.add("rightsEvidenceEntryId")
        if set(dep) != expected:
            raise ValueError("validation: unsupported-dependency-fields")
        if (not isinstance(dep.get("id"), str) or not IDENTIFIER.fullmatch(dep["id"]) or
                not isinstance(dep.get("version"), str) or not dep["version"] or len(dep["version"]) > 200):
            raise ValueError("validation: dependency-identity")
        key = (dep["kind"], dep.get("id"), dep.get("version"))
        if key in dep_keys: raise ValueError("validation: duplicate-dependency")
        dep_keys.add(key)
        if status == "included":
            if not isinstance(dep.get("entryId"), str) or not IDENTIFIER.fullmatch(dep["entryId"]):
                raise ValueError("validation: dependency-entry-id")
            linked = entry_by_id.get(dep.get("entryId"))
            if (not linked or linked.get("kind") != "dependency" or linked.get("dependencyKind") != dep["kind"] or
                    linked.get("availability") != "included" or linked.get("sha256") != dep.get("sha256") or linked.get("bytes") != dep.get("bytes")):
                raise ValueError("reference-unresolved: included-dependency")
        elif status == "reference-only":
            if not isinstance(dep.get("sha256"), str) or not DIGEST.fullmatch(dep["sha256"]) or not isinstance(dep.get("bytes"), int) or isinstance(dep.get("bytes"), bool) or dep["bytes"] < 0:
                raise ValueError("validation: reference-dependency")
        else:
            if dep.get("sha256") is not None or dep.get("bytes") is not None or dep.get("unavailableReason") not in UNAVAILABLE_REASONS:
                raise ValueError("validation: unavailable-dependency")
        if dep.get("kind") == "license" and dep.get("rightsStatus") not in ("unresolved", "evidence-recorded"):
            raise ValueError("validation: license-rights-status")
        if dep.get("kind") == "license" and dep.get("rightsStatus") == "evidence-recorded":
            if not isinstance(dep.get("rightsEvidenceEntryId"), str) or not IDENTIFIER.fullmatch(dep["rightsEvidenceEntryId"]):
                raise ValueError("validation: rights-evidence-id")
            evidence = entry_by_id.get(dep.get("rightsEvidenceEntryId"))
            if not evidence or evidence.get("kind") != "evidence": raise ValueError("reference-unresolved: rights-evidence")
    for entry in entries:
        if entry["kind"] == "dependency" and not any(d.get("availability") == "included" and d.get("entryId") == entry["id"] and d.get("kind") == entry["dependencyKind"] for d in deps):
            raise ValueError("reference-unresolved: unclaimed-dependency-entry")
        if entry["availability"] == "reference-only":
            ref = entry["reference"]
            target = next((d for d in deps if d.get("kind") == ref["dependencyKind"] and d.get("id") == ref["id"] and d.get("version") == ref["version"]), None)
            if not target or target["availability"] == "unavailable" or target.get("sha256") != ref["sha256"] or target.get("bytes") != ref["bytes"]:
                raise ValueError("reference-unresolved: reference-entry-target")
    if "formatCapability" in pkg and not any(row.get("unavailableReason") == "not-redistributable" for row in [*entries, *deps]):
        raise ValueError("validation: unused-format-capability")
    checks.append("dependency-entry-closure")
    return checks


def native_dependency_refs(pkg: dict) -> set[tuple[str, str, str]]:
    entry = next((row for row in pkg["entries"] if row.get("id") == "entry:native-project" and
                  row.get("kind") == "evidence" and row.get("availability") == "included"), None)
    if not entry or not isinstance(entry.get("data"), str):
        return set()
    try:
        project = read_json_bytes(entry["data"].encode("utf-8"), MAX_PACKAGE)
    except (json.JSONDecodeError, TypeError):
        raise ValueError("validation: embedded-native-project-json")
    if not isinstance(project, dict) or not isinstance(project.get("revisions"), list) or not isinstance(project.get("runs"), list):
        raise ValueError("validation: embedded-native-project-shape")
    refs: set[tuple[str, str, str]] = set()
    def add(kind, item):
        if (not isinstance(item, dict) or not isinstance(item.get("id"), str) or not IDENTIFIER.fullmatch(item["id"]) or
                not isinstance(item.get("version"), str) or not item["version"] or len(item["version"]) > 200):
            raise ValueError("validation: native-dependency-identity")
        refs.add((kind, item["id"], item["version"]))
    for revision in project["revisions"]:
        if not isinstance(revision, dict) or not isinstance(revision.get("document"), dict):
            raise ValueError("validation: native-revision-shape")
        packs = revision["document"].get("packs", [])
        if not isinstance(packs, list): raise ValueError("validation: native-revision-packs")
        for pack in packs: add("data", pack)
    for run in project["runs"]:
        if not isinstance(run, dict): raise ValueError("validation: native-run-shape")
        packs = run.get("packs", [])
        if not isinstance(packs, list): raise ValueError("validation: native-run-packs")
        for pack in packs: add("data", pack)
        manifest = run.get("manifest")
        if not isinstance(manifest, dict): raise ValueError("validation: native-run-manifest")
        models = manifest.get("models", [])
        if not isinstance(models, list): raise ValueError("validation: native-run-models")
        for model in models: add("model", model)
    return refs


def findings(pkg: dict) -> dict:
    entries, deps = pkg["entries"], pkg["dependencies"]
    omitted = [{"id": row.get("id"), "kind": row.get("kind"), "required": row.get("required"),
                "availability": row.get("availability"), "reason": row.get("unavailableReason")}
               for row in entries if row.get("availability") != "included"]
    unavailable_deps = [{"kind": d.get("kind"), "id": d.get("id"), "version": d.get("version"),
                         "availability": d.get("availability"), "reason": d.get("unavailableReason"),
                         "rightsStatus": d.get("rightsStatus")} for d in deps if d.get("availability") != "included"]
    expected = native_dependency_refs(pkg)
    declared = {(d.get("kind"), d.get("id"), d.get("version")) for d in deps}
    native_missing = sorted(expected - declared)
    secret_hits = []
    def walk(value, path):
        if isinstance(value, dict):
            for k, v in value.items():
                if str(k).casefold() in SECRET_KEYS: secret_hits.append(path + "." + str(k))
                walk(v, path + "." + str(k))
        elif isinstance(value, list):
            for i, child in enumerate(value): walk(child, f"{path}[{i}]")
    walk(entries, "entries")
    native_entry = next((row for row in entries if row.get("id") == "entry:native-project" and isinstance(row.get("data"), str)), None)
    if native_entry:
        try:
            walk(read_json_bytes(native_entry["data"].encode("utf-8"), MAX_PACKAGE), "embeddedNativeProject")
        except (UnicodeError, json.JSONDecodeError, ValueError):
            pass  # Dependency validation reports malformed embedded native JSON.
    complete_claim = pkg.get("completeness", {}).get("state") == "complete"
    replay_claim = pkg.get("replayCompatibility", {}).get("state") == "declared-compatible"
    blockers = []
    if native_missing: blockers.append("NATIVE_DEPENDENCIES_UNDECLARED")
    if unavailable_deps: blockers.append("DEPENDENCY_CONTENT_OMITTED")
    if pkg.get("completeness", {}).get("dependencyInventory") != "complete": blockers.append("DEPENDENCY_INVENTORY_NOT_COMPLETE")
    if any(row.get("required") and row.get("availability") != "included" for row in entries): blockers.append("REQUIRED_CONTENT_NOT_INCLUDED")
    if pkg.get("completeness", {}).get("requestedState") == "incomplete": blockers.append("DECLARED_INCOMPLETE")
    if pkg.get("completeness", {}).get("state") == "complete" and pkg.get("completeness", {}).get("requestedState") != "complete":
        blockers.append("COMPLETE_STATE_CONFLICTS_WITH_REQUEST")
    licenses = [d for d in deps if d.get("kind") == "license"]
    if not licenses: blockers.append("LICENSE_INVENTORY_MISSING")
    if any(d.get("rightsStatus") != "evidence-recorded" or
           not any(e.get("id") == d.get("rightsEvidenceEntryId") and e.get("kind") == "evidence" and e.get("availability") == "included" for e in entries)
           for d in licenses): blockers.append("RIGHTS_EVIDENCE_MISSING")
    if complete_claim and blockers: blockers.append("COMPLETE_CLAIM_CONFLICTS_WITH_DISCLOSURE")
    if replay_claim and blockers: blockers.append("REPLAY_CLAIM_CONFLICTS_WITH_DISCLOSURE")
    return {"entries": {"total": len(entries), "omitted": omitted}, "dependencies": {
                "declared": len(deps), "unavailable": unavailable_deps,
                "nativeDataModelRefs": len(expected), "nativeRefsNotDeclared": [list(x) for x in native_missing]},
            "redaction": {"knownSecretKeyMatches": secret_hits,
                          "scope": "structured JSON key-name scan only; free text, source strings, external bodies and all other sensitive content are not proven absent"},
            "claims": {"requestedCompleteness": pkg.get("completeness", {}).get("requestedState"),
                       "completeness": pkg.get("completeness", {}).get("state"),
                       "dependencyInventory": pkg.get("completeness", {}).get("dependencyInventory"),
                       "replay": pkg.get("replayCompatibility", {}).get("state"), "independentBlockers": blockers}}


def audit(path: Path) -> dict:
    raw = path.read_bytes()
    if len(raw) > MAX_ZIP:
        raise ValueError("resource-limit: input-bytes")
    transport = "json"
    checks = []
    if raw[:4] == b"PK\x03\x04":
        transport = "zip"
        envelope, members = safe_zip(path)
        pkg, zip_checks = package_from_zip(envelope, members)
        # Check transport-envelope integrity independently of package integrity.
        body = {k: v for k, v in envelope.items() if k != "integrity"}
        integ = envelope.get("integrity", {})
        body_text = canonical(body)
        if integ.get("bytes") != len(body_text.encode("utf-8")) or integ.get("sha256") != digest_text(body_text):
            raise ValueError("integrity: zip-envelope")
        checks.extend(zip_checks + ["zip-envelope-hash"])
    else:
        pkg = read_json_bytes(raw, MAX_PACKAGE)
    if not isinstance(pkg, dict):
        raise ValueError("validation: package-root")
    checks.extend(verify_integrity(pkg))
    return {"schema": "independent-research-package-audit@1", "input": path.name, "transport": transport,
            "inputBytes": len(raw), "inputSHA256": hashlib.sha256(raw).hexdigest(), "checks": checks,
            "observations": findings(pkg),
            "limits": ["Read-only inert parsing; no extraction or package code execution.",
                       "Redaction check detects a small set of secret-like key names only.",
                       "Dependency comparison covers pack and model identities explicitly represented in embedded native history.",
                       "No rights, replay, scientific, provenance authenticity, or full privacy qualification."]}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("package", type=Path, help="existing research-package JSON or ZIP file")
    args = parser.parse_args()
    try:
        report = audit(args.package)
    except (OSError, RuntimeError, ValueError, json.JSONDecodeError, zipfile.BadZipFile, UnicodeError) as exc:
        print(json.dumps({"schema": "independent-research-package-audit@1", "state": "rejected",
                          "reason": str(exc)}, indent=2))
        return 2
    print(json.dumps({"state": "inspected-inertly", **report}, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
