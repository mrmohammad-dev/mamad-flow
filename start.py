"""Run a source checkout with its own local Python environment."""

import os
import subprocess
import sys
import venv
from pathlib import Path

ROOT = Path(__file__).resolve().parent
ENV = ROOT / ".venv"
PYTHON = ENV / ("Scripts/python.exe" if os.name == "nt" else "bin/python")


def main():
    if sys.version_info < (3, 11):  # noqa: UP036
        raise SystemExit("Install Python 3.11 or newer.")
    if not PYTHON.is_file():
        print("Creating a virtual environment for Mamad Flow...", flush=True)
        venv.create(ENV, with_pip=True)
    manifest = (ROOT / "pyproject.toml").read_bytes()
    marker = ENV / ".mamad-flow-installed"
    if not marker.is_file() or marker.read_bytes() != manifest:
        subprocess.run([str(PYTHON), "-m", "pip", "install", "."], check=True, cwd=ROOT)
        marker.write_bytes(manifest)
    return subprocess.call([str(PYTHON), "-m", "mamad_flow", *sys.argv[1:]], cwd=ROOT)


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except KeyboardInterrupt:
        pass
