#!/usr/bin/env python3
"""One no-body, one-byte HTTPS diagnostic for an exact public ioChem output URL."""

from __future__ import annotations

import json
import os
from pathlib import Path
import time
import urllib.error
import urllib.parse
import urllib.request


REPOSITORY = "wowo515151/crystal-developer"
ITEM_ID = "000010270"
SOURCE_ORIGIN = "https://iochem-bd.bsc.es"
SOURCE_PATH = "/browse/bitstreams/fba39b63-b000-4fca-b141-6dbb4bc6ce6a/download"
SOURCE_URL = SOURCE_ORIGIN + SOURCE_PATH
EXPECTED_BYTES = 717_603
TIMEOUT_SECONDS = 15
OUTPUT = Path("dataviewer-evidence/iochem-redirect-diagnostic.json")


def safe_location(raw: str | None) -> dict[str, object] | None:
    if not raw:
        return None
    target = urllib.parse.urlsplit(urllib.parse.urljoin(SOURCE_URL, raw))
    return {
        "protocol": target.scheme + ":",
        "origin": f"{target.scheme}://{target.netloc}",
        "authority": target.netloc,
        "path": target.path,
        "hasQuery": bool(target.query),
        "hasFragment": bool(target.fragment),
        "hasCredentials": bool(target.username or target.password),
    }


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):  # type: ignore[no-untyped-def]
        return None


def main() -> None:
    assert os.environ.get("GITHUB_ACTIONS") == "true"
    assert os.environ.get("RUNNER_ENVIRONMENT") == "github-hosted"
    assert os.environ.get("RUNNER_OS") == "Linux"
    assert os.environ.get("GITHUB_EVENT_NAME") == "workflow_dispatch"
    assert os.environ.get("GITHUB_REPOSITORY") == REPOSITORY
    assert os.environ.get("GITHUB_REF") == "refs/heads/main"
    assert os.environ.get("HOSTED_EXECUTION_AUTHORIZED") == "true"

    started_at = time.time()
    started = time.monotonic()
    receipt: dict[str, object] = {
        "schema": 1,
        "state": "running",
        "startedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(started_at)),
        "itemId": ITEM_ID,
        "sourceObject": "Gaussian output; response body not read",
        "sourcePage": f"{SOURCE_ORIGIN}/browse/handle/100/7732",
        "officialDownloadLink": SOURCE_URL,
        "expectedCompressedBytes": EXPECTED_BYTES,
        "request": {
            "method": "GET",
            "origin": SOURCE_ORIGIN,
            "path": SOURCE_PATH,
            "range": "bytes=0-0",
            "maxSeconds": TIMEOUT_SECONDS,
            "redirect": "manual; no follow",
            "tlsVerification": "urllib default certificate verification; no override",
            "credentials": "none",
            "headers": ["Range", "Accept", "Accept-Encoding", "Origin", "User-Agent"],
            "responseBody": "closed without reading",
        },
        "response": None,
        "run": {
            "id": os.environ.get("GITHUB_RUN_ID"),
            "attempt": os.environ.get("GITHUB_RUN_ATTEMPT"),
            "commit": os.environ.get("GITHUB_SHA"),
        },
    }

    def save() -> None:
        OUTPUT.parent.mkdir(parents=True, exist_ok=True)
        OUTPUT.write_text(json.dumps(receipt, indent=2) + "\n", encoding="utf-8")

    save()
    request = urllib.request.Request(
        SOURCE_URL,
        method="GET",
        headers={
            "User-Agent": "CrystalDeveloper-SourceExpansionProbe/1.0",
            "Origin": "https://wowo515151.github.io",
            "Accept": "application/gzip, application/octet-stream;q=0.9",
            "Accept-Encoding": "identity",
            "Range": "bytes=0-0",
        },
    )
    opener = urllib.request.build_opener(NoRedirect())
    try:
        try:
            response = opener.open(request, timeout=TIMEOUT_SECONDS)
        except urllib.error.HTTPError as error:
            response = error
        with response:
            location = response.headers.get("Location")
            receipt["response"] = {
                "status": response.code,
                "responseUrl": {
                    "origin": urllib.parse.urlsplit(response.geturl()).scheme + "://"
                    + urllib.parse.urlsplit(response.geturl()).netloc,
                    "authority": urllib.parse.urlsplit(response.geturl()).netloc,
                    "path": urllib.parse.urlsplit(response.geturl()).path,
                },
                "location": safe_location(location),
                "contentType": response.headers.get("Content-Type"),
                "contentLength": response.headers.get("Content-Length"),
                "contentRange": response.headers.get("Content-Range"),
                "acceptRanges": response.headers.get("Accept-Ranges"),
                "elapsedMs": round((time.monotonic() - started) * 1000),
                "bytesRead": 0,
            }
        receipt["state"] = "completed"
        receipt["finishedAt"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
        save()
    except Exception as error:  # noqa: BLE001 - bounded diagnostic receipt only
        receipt["state"] = "failed"
        receipt["finishedAt"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
        receipt["error"] = {
            "type": type(error).__name__,
            "message": str(error)[:400],
            "elapsedMs": round((time.monotonic() - started) * 1000),
        }
        save()
        raise


if __name__ == "__main__":
    main()
