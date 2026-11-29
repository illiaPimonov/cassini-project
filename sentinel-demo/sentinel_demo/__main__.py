"""Sentinel-2 change demo: ten incidents in Crimea on Copernicus Sentinel-2 L2A frames with a simulated change.

    python -m sentinel_demo fetch [--case crimea-01 ...]   # real frames + synthetic patch + previews (network)
    python -m sentinel_demo run [--reset]                  # files -> zones, incidents, sound packets, links (offline)
    python -m sentinel_demo reset                          # delete the demo zones and incidents (by provenance)

Environment: SENTINEL_DATA_DIR (default demo/sentinel2), SENTINEL_PREVIEW_DIR (default web/public/demo/sentinel2),
API_URL (default http://localhost:8080), SENTINEL_DATABASE_URL (only for reset), SENTINEL_WEB_URL (for the links),
CASSINI_CLIENT_DIR (decoder for the sound packets).
Exit code: 0 ok, 1 error, 3 no change found in a case (that case created nothing).
"""
from __future__ import annotations

import argparse
import json
import logging
import os
import sys
from pathlib import Path

from . import demo, fetch
from .change import GridMismatch

ROOT = Path(__file__).resolve().parents[2]


def main(argv=None) -> int:
    p = argparse.ArgumentParser(prog="sentinel_demo", description=__doc__,
                                formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest="cmd", required=True)
    f = sub.add_parser("fetch")
    f.add_argument("--case", action="append", help="only these case ids")
    r = sub.add_parser("run")
    r.add_argument("--reset", action="store_true", help="first delete the demo zones and incidents")
    sub.add_parser("reset")
    args = p.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")

    root = Path(os.environ.get("SENTINEL_DATA_DIR") or ROOT / "demo" / "sentinel2")
    try:
        if args.cmd == "fetch":
            previews = Path(os.environ.get("SENTINEL_PREVIEW_DIR") or ROOT / "web" / "public" / "demo" / "sentinel2")
            manifests = fetch.fetch_crimea(root, previews, args.case)
            print(json.dumps([{"case": m["case"], "scene": m["scenes"][0]["id"], "date": m["scenes"][0]["datetime"],
                               "crs": m["crs"], "changedPixels": m["patch"]["changedPixels"]} for m in manifests]))
            return 0
        if args.cmd == "reset" or args.reset:
            url = os.environ.get("SENTINEL_DATABASE_URL")
            if not url:
                raise demo.DemoError("reset needs SENTINEL_DATABASE_URL.")
            print(json.dumps(demo.reset(url)))
            if args.cmd == "reset":
                return 0
        result = demo.run_crimea(root, api_url=os.environ.get("API_URL", "http://localhost:8080"),
                                 web_url=os.environ.get("SENTINEL_WEB_URL", "http://localhost:3000"))
        print(json.dumps(result, ensure_ascii=False))
        return 0
    except demo.DemoError as e:
        print(f"sentinel-demo: {e}", file=sys.stderr)
        return 3 if "no change" in str(e) else 1
    except GridMismatch as e:
        print(f"sentinel-demo: rasters are not on one grid: {e}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
