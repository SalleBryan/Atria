"""One temporary folder for a whole run, taken away at its end.

Every `cdk.App` a test makes leaves its built stacks in the system's temporary
folder, some 25 MB each, and nothing ever removes them.
"""

from __future__ import annotations

import os
import shutil
import tempfile

# Set before aws_cdk is imported: its own process reads these when it starts.
HELD = tempfile.mkdtemp(prefix="atria-infra-")
os.environ.update(TMPDIR=HELD, TEMP=HELD, TMP=HELD)
tempfile.tempdir = HELD


def pytest_unconfigure() -> None:
    shutil.rmtree(HELD, ignore_errors=True)
