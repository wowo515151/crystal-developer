"""Acquire hash-pinned binary wheels and install only on an approved hosted runner."""
import hashlib
import json
import os
from pathlib import Path
import platform
import re
import subprocess
import sys
import urllib.parse
import urllib.request


def hosted():
    required = {'GITHUB_ACTIONS':'true','RUNNER_ENVIRONMENT':'github-hosted','RUNNER_OS':'Linux',
                'RUNNER_ARCH':'X64','GITHUB_REPOSITORY':'wowo515151/crystal-developer',
                'GITHUB_EVENT_NAME':'workflow_dispatch','GITHUB_REF':'refs/heads/main'}
    for key, expected in required.items():
        if os.environ.get(key) != expected:
            raise RuntimeError('Orbital preparation requires the approved hosted runner: ' + key)
    if sys.version_info[:2] != (3,12) or platform.machine() != 'x86_64':
        raise RuntimeError('Orbital toolchain requires CPython3.12 on Linux x86_64')


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise RuntimeError('Orbital wheel redirects are forbidden')


def main():
    hosted()
    root = Path.cwd().resolve()
    pins = json.loads((root/'orbital-pipeline/wheel-pins.json').read_text())
    packages = pins['packages']
    if {p['name'] for p in packages} != {'pyscf','numpy','scipy','h5py','setuptools'} or len(packages) != 5:
        raise RuntimeError('Unexpected orbital toolchain package set')
    wheels = root/'.orbital-wheels'
    wheels.mkdir(exist_ok=True)
    if wheels.is_symlink():
        raise RuntimeError('Wheel directory must not be linked')
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}),NoRedirect())
    total = 0
    for pin in packages:
        url = urllib.parse.urlsplit(pin['url'])
        name = pin['filename']
        if (url.scheme != 'https' or url.netloc != 'files.pythonhosted.org' or url.query or url.fragment
                or url.username or Path(name).name != name or not name.endswith('.whl')
                or not re.fullmatch(r'[0-9a-f]{64}',pin['sha256']) or not 0 < pin['bytes'] < 100*1024*1024):
            raise RuntimeError('Unsafe orbital wheel identity')
        target = wheels/name
        if target.exists() or target.is_symlink():
            raise RuntimeError('Orbital acquisition requires an empty wheel directory')
        digest = hashlib.sha256(); size = 0
        request = urllib.request.Request(pin['url'],headers={'User-Agent':'CrystalDeveloper-Orbitals/1'})
        with opener.open(request,timeout=60) as response, target.open('xb') as output:
            if response.status != 200 or response.geturl() != pin['url']:
                raise RuntimeError('Unexpected wheel response')
            while True:
                block = response.read(1024*1024)
                if not block: break
                size += len(block); total += len(block)
                if size > pin['bytes'] or total > 150*1024*1024:
                    raise RuntimeError('Orbital wheel acquisition exceeded its size bound')
                digest.update(block); output.write(block)
        if size != pin['bytes'] or digest.hexdigest() != pin['sha256']:
            raise RuntimeError('Orbital wheel integrity mismatch: '+pin['name'])
    venv = root/'.orbital-python'
    if venv.exists() or venv.is_symlink():
        raise RuntimeError('Orbital toolchain requires a new isolated environment')
    subprocess.run([sys.executable,'-I','-B','-m','venv',str(venv)],check=True,timeout=120)
    executable = venv/'bin/python'
    subprocess.run([str(executable),'-I','-B','-m','pip','--isolated','--disable-pip-version-check',
                    'install','--no-index','--no-deps','--no-compile','--no-cache-dir','--only-binary=:all:',
                    '--require-hashes','--find-links',str(wheels),'-r',str(root/'orbital-pipeline/requirements.lock')],
                   check=True,timeout=300)
    print(json.dumps({'state':'installed-on-hosted-only','packages':[{k:p[k] for k in ('name','version','sha256')} for p in packages],
                      'python':platform.python_version(),'totalWheelBytes':total}))


if __name__ == '__main__':
    main()
