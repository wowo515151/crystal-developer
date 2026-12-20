"""Capture exact GitHub run evidence or normalize already retained log bytes.

Normalization is offline. Neither mode executes or extracts archive contents.
"""
import argparse
import datetime
import hashlib
import io
import json
import re
import subprocess
import zipfile
from pathlib import Path

REPOSITORY = 'wowo515151/crystal-developer'
LIMIT = 8 * 1024 * 1024


def require(condition, message):
    if not condition:
        raise ValueError(message)


def now():
    return datetime.datetime.now(datetime.timezone.utc).isoformat()


def sha(data):
    return hashlib.sha256(data).hexdigest()


def encode(value):
    return (json.dumps(value, indent=2, ensure_ascii=True) + '\n').encode('utf-8')


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=True).encode('utf-8')


def read_bounded(path, limit):
    with Path(path).open('rb') as stream:
        data = stream.read(limit + 1)
    require(len(data) <= limit, 'Evidence byte limit exceeded')
    return data


def validate_identity(run, source, probe, prefix):
    require(re.fullmatch(r'[1-9][0-9]{0,19}', run), 'Invalid run ID')
    require(re.fullmatch(r'[a-f0-9]{40}', source), 'Invalid source SHA')
    require(re.fullmatch(r'[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}', probe), 'Invalid probe ID')
    require(re.fullmatch(r'[A-Z][A-Z0-9_]{1,80}', prefix), 'Invalid marker prefix')


def validate_metadata(data, run, source):
    metadata = json.loads(data)
    require(str(metadata.get('databaseId')) == run and metadata.get('headSha') == source and
            metadata.get('status') == 'completed' and metadata.get('attempt') == 1,
            'Run identity or completion mismatch')
    require(metadata.get('url') == f'https://github.com/{REPOSITORY}/actions/runs/{run}', 'Run URL mismatch')
    return metadata


def normalize(metadata_bytes, logs, run, source, probe, prefix):
    """Accept equal aggregate/step copies, reject conflicting or same-entry repeats."""
    validate_identity(run, source, probe, prefix)
    require(len(metadata_bytes) <= LIMIT and len(logs) <= LIMIT, 'Evidence byte limit exceeded')
    metadata = validate_metadata(metadata_bytes, run, source)
    require(metadata.get('conclusion') == 'success', 'Run did not succeed; retain raw evidence')
    pattern = re.compile(r'(\S+Z) (' + re.escape(prefix) + r'_(?:RESULT|CLEANUP))=(\{.*\})')
    entries, markers, values = [], [], {}
    with zipfile.ZipFile(io.BytesIO(logs)) as archive:
        rows = archive.infolist()
        require(0 < len(rows) <= 64 and sum(row.file_size for row in rows) <= LIMIT, 'Log archive limit exceeded')
        require(len({row.filename for row in rows}) == len(rows), 'Duplicate archive entry')
        for row in rows:
            require(not row.is_dir() and 0 <= row.file_size <= LIMIT, 'Invalid log entry')
            data = archive.read(row)
            require(len(data) == row.file_size, 'Log entry size mismatch')
            entries.append({'name': row.filename, 'bytes': len(data), 'sha256': sha(data)})
            seen = set()
            for line in data.decode('utf-8').splitlines():
                match = pattern.fullmatch(line)
                if not match:
                    continue
                timestamp, name, payload = match.groups()
                require(name not in seen, 'Repeated marker in one log entry')
                seen.add(name)
                value = json.loads(payload)
                require(isinstance(value, dict), 'Marker must contain an object')
                if name in values:
                    require(canonical(values[name]) == canonical(value), 'Conflicting aggregate/step markers')
                values[name] = value
                markers.append({'entry': row.filename, 'timestamp': timestamp, 'marker': name,
                                'payloadCanonicalSHA256': sha(canonical(value))})
    result_name, cleanup_name = prefix + '_RESULT', prefix + '_CLEANUP'
    require(set(values) == {result_name, cleanup_name}, 'Missing result or cleanup marker')
    result = values[result_name]
    require(result.get('sourceCommit') == source and str(result.get('runId')) == run and result.get('probe') == probe,
            'Result identity mismatch')
    receipt = {'run': run, 'source': source, 'probe': probe, 'prefix': prefix,
               'metadata': {'bytes': len(metadata_bytes), 'sha256': sha(metadata_bytes)},
               'officialLogsZIP': {'bytes': len(logs), 'sha256': sha(logs)},
               'entries': entries, 'markers': markers, 'equalCrossEntryCopiesAccepted': True}
    return receipt, result, values[cleanup_name]


def write_new(path, data):
    with path.open('xb') as stream:
        stream.write(data)


def gh(args, limit):
    data = subprocess.run(['gh', *args], stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                          check=True, timeout=60).stdout
    require(len(data) <= limit, 'GitHub response limit exceeded')
    return data


def capture(directory, run, source, probe, prefix):
    validate_identity(run, source, probe, prefix)
    directory.mkdir(parents=False, exist_ok=False)
    started = now()
    metadata = gh(['run', 'view', run, '--repo', REPOSITORY, '--json',
                   'databaseId,headSha,status,conclusion,event,attempt,createdAt,updatedAt,url,workflowName'], LIMIT)
    metadata_at = now()
    write_new(directory / 'metadata.json', metadata)
    write_new(directory / 'metadata-capture-time.json', encode({'startedAtUTC': started, 'retrievedAtUTC': metadata_at}))
    validate_metadata(metadata, run, source)
    logs = gh(['api', f'repos/{REPOSITORY}/actions/runs/{run}/logs'], LIMIT)
    logs_at = now()
    write_new(directory / 'official-logs.zip', logs)
    write_new(directory / 'logs-capture-time.json', encode({'retrievedAtUTC': logs_at}))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('mode', choices=['capture', 'normalize'])
    parser.add_argument('directory', type=Path)
    parser.add_argument('--run', required=True)
    parser.add_argument('--source', required=True)
    parser.add_argument('--probe', required=True)
    parser.add_argument('--prefix', required=True)
    args = parser.parse_args()
    validate_identity(args.run, args.source, args.probe, args.prefix)
    if args.mode == 'capture':
        capture(args.directory, args.run, args.source, args.probe, args.prefix)
        return
    metadata = read_bounded(args.directory / 'metadata.json', LIMIT)
    logs = read_bounded(args.directory / 'official-logs.zip', LIMIT)
    receipt, result, cleanup = normalize(metadata, logs, args.run, args.source, args.probe, args.prefix)
    output = args.directory / 'normalized'
    output.mkdir(exist_ok=False)
    for name, value in [('result.json', result), ('cleanup.json', cleanup), ('normalization.json', receipt)]:
        write_new(output / name, encode(value))


if __name__ == '__main__':
    main()
