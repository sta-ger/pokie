#!/usr/bin/env python3
"""Validate a POKIE Stake Engine export with the original slotgame-1 release validator.

The original `validate_publish.py` hardcodes the math-sdk release filenames
(`lookUpTable_<mode>_0.csv`). POKIE names its lookup tables `lookup_<mode>.csv` and points at them from
`index.json`, which is what Stake Engine itself reads. This wrapper therefore calls the original
validator's own `validate_mode()` directly with each mode entry from the POKIE `index.json`, so the
books/LUT content, event conservation and RTP band are checked by the original release code without
requiring a copy or rename of the artifact.

Requires the original checkout and a Python environment with `zstandard` installed.

Example (from the repository root, after `npm run build-esm` and a POKIE export):

    python3 examples/slotgame1-stake-port/reference/validate_pokie_artifact.py \
        --publish-dir examples/slotgame1-stake-port/out/stake
"""

from __future__ import annotations

import argparse
import importlib.util
import json
import pathlib
import sys

DEFAULT_ORIGINAL = pathlib.Path("/home/stager/Work/reelwin/math-sdk/games/slotgame-1")


def load_validator(original_dir: pathlib.Path):
    validator_path = original_dir / "validate_publish.py"
    if not validator_path.is_file():
        raise SystemExit(f"Original validator not found: {validator_path}")
    spec = importlib.util.spec_from_file_location("slotgame1_validate_publish", validator_path)
    if spec is None or spec.loader is None:
        raise SystemExit(f"Could not load original validator: {validator_path}")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--publish-dir", type=pathlib.Path, required=True)
    parser.add_argument("--original", type=pathlib.Path, default=DEFAULT_ORIGINAL)
    args = parser.parse_args()

    index_path = args.publish_dir / "index.json"
    index = json.loads(index_path.read_text(encoding="utf-8"))
    validator = load_validator(args.original)

    failures = 0
    for entry in index["modes"]:
        try:
            report = validator.validate_mode(args.publish_dir, entry["name"], entry)
            print(json.dumps({"status": "PASS", **report}, sort_keys=True), flush=True)
        except Exception as error:  # noqa: BLE001 - the original validator reports via exceptions
            failures += 1
            print(json.dumps({"status": "FAIL", "mode": entry["name"], "error": str(error)}, sort_keys=True), flush=True)

    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
