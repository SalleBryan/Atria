"""The app's whole journeys, against the real services (NFR-MNT-05).

Starts tools/local_api.py, runs app/journeys and stops it again:

    python tools/app_journeys.py                    # all of them
    python tools/app_journeys.py booking_test.dart  # one

No phone or emulator is needed: the app is drawn in memory, at a phone's size.
"""

from __future__ import annotations

import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PORT = 8812
API = f"http://127.0.0.1:{PORT}"


def ready() -> bool:
    try:
        with urllib.request.urlopen(f"{API}/local/ready", timeout=5) as answer:
            return bool(answer.status == 200)
    except (urllib.error.URLError, OSError):
        return False


def main() -> int:
    flutter = shutil.which("flutter")
    if not flutter:
        raise SystemExit("flutter is not on the PATH")
    if ready():
        raise SystemExit(f"something already answers on port {PORT}; stop it first")
    server = subprocess.Popen(
        [sys.executable, str(ROOT / "tools/local_api.py"), "--port", str(PORT)]
    )
    try:
        while not ready():
            if server.poll() is not None:
                raise SystemExit("the local server stopped before it was ready")
            time.sleep(0.5)
        chosen = [f"journeys/{name}" for name in sys.argv[1:]] or ["journeys"]
        # One at a time: they share the one hospital, and each opens it anew.
        return subprocess.run(
            [flutter, "test", "-j", "1", f"--dart-define=ATRIA_API_BASE={API}", *chosen],
            cwd=ROOT / "app",
        ).returncode
    finally:
        server.terminate()
        server.wait()


if __name__ == "__main__":
    sys.exit(main())
