"""Proposed hosted-only, non-executing TypeScript archive inspection."""
import base64
import hashlib
import io
import json
import os
from pathlib import PurePosixPath
import re
import tarfile
import urllib.request

URL = "https://registry.npmjs.org/typescript/-/typescript-5.9.3.tgz"
SRI = "sha512-jl1vZzPDinLr9eUt3J/t7V6FgNEw9QjvBPdysz9KfQDD41fQrC2Y4vKQdiaUpFT4bXlb1RHhLpp8wtm6M5TgSw=="
MAX_ARCHIVE = 16 * 1024 * 1024
MAX_MEMBERS = 2000
MAX_MEMBER = 32 * 1024 * 1024
MAX_TOTAL = 128 * 1024 * 1024


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise ValueError("redirect refused")


def inspect():
    assert os.environ.get("GITHUB_ACTIONS") == "true"
    assert os.environ.get("RUNNER_ENVIRONMENT") == "github-hosted"
    assert os.environ.get("RUNNER_OS") == "Linux"
    assert os.environ.get("GITHUB_REPOSITORY") == "wowo515151/crystal-developer"
    assert os.environ.get("GITHUB_REF") == "refs/heads/main"
    assert os.environ.get("GITHUB_RUN_ATTEMPT") == "1"
    expected = os.environ.get("EXPECTED_SHA", "")
    assert re.fullmatch("[a-f0-9]{40}", expected) and expected == os.environ.get("GITHUB_SHA")
    lock = json.loads(open("package-lock.json", "rb").read())
    pin = lock["packages"]["node_modules/typescript"]
    assert pin["version"] == "5.9.3" and pin["resolved"] == URL
    assert pin["integrity"] == SRI and pin["license"] == "Apache-2.0"
    assert not pin.get("dependencies") and not pin.get("optionalDependencies")
    opener = urllib.request.build_opener(NoRedirect())
    with opener.open(urllib.request.Request(URL, headers={"Accept": "application/octet-stream"}), timeout=30) as response:
        assert response.status == 200 and response.geturl() == URL
        length = response.headers.get("Content-Length")
        assert length is not None and 0 < int(length) <= MAX_ARCHIVE
        archive = response.read(MAX_ARCHIVE + 1)
        assert len(archive) == int(length) and len(archive) <= MAX_ARCHIVE
    expected_digest = base64.b64decode(SRI.split("-", 1)[1], validate=True)
    assert hashlib.sha512(archive).digest() == expected_digest
    inventory, names, total, metadata = [], set(), 0, None
    notices = set()
    with tarfile.open(fileobj=io.BytesIO(archive), mode="r|gz") as stream:
        for member in stream:
            assert len(names) < MAX_MEMBERS
            path = PurePosixPath(member.name)
            assert path.parts and path.parts[0] == "package" and not path.is_absolute()
            assert ".." not in path.parts and str(path) == member.name.rstrip("/")
            assert member.name not in names
            names.add(member.name)
            if member.isdir():
                assert member.size == 0
                continue
            assert member.isfile() and 0 <= member.size <= MAX_MEMBER
            total += member.size
            assert total <= MAX_TOTAL
            reader = stream.extractfile(member)
            assert reader is not None
            data = reader.read(member.size + 1)
            assert len(data) == member.size
            inventory.append((member.name, member.size, hashlib.sha256(data).hexdigest()))
            if member.name == "package/package.json":
                assert len(data) <= 65536
                metadata = json.loads(data)
            if member.name in ("package/LICENSE.txt", "package/ThirdPartyNoticeText.txt"):
                notices.add(member.name)
    assert metadata and metadata.get("name") == "typescript" and metadata.get("version") == "5.9.3"
    assert metadata.get("license") == "Apache-2.0"
    assert not metadata.get("dependencies") and not metadata.get("optionalDependencies")
    assert len(notices) == 2 and "package/lib/tsc.js" in names
    fingerprint = hashlib.sha256(json.dumps(sorted(inventory), separators=(",", ":")).encode()).hexdigest()
    code = "ts5.9.3-apache2-members" + str(len(inventory)) + "-sha256" + fingerprint
    assert re.fullmatch("[A-Za-z0-9.-]{1,160}", code)
    with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf8") as output:
        output.write("code=" + code + "\n")


if __name__ == "__main__":
    inspect()
