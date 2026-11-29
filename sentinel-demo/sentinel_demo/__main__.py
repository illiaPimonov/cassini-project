"""Krkonose snow change demo (Copernicus Sentinel-2 L2A).

    python -m sentinel_demo fetch --source earth-search|cdse|synthetic [--before ID --after ID]
    python -m sentinel_demo run [--reset]      # files in SENTINEL_DATA_DIR -> zone, event, sound, link
    python -m sentinel_demo reset              # delete this scenario's zones and events (by provenance)

Environment: SENTINEL_DATA_DIR (default demo/sentinel2), API_URL (default http://localhost:8080),
SENTINEL_FIXTURE (mock_v2 fixture), SENTINEL_DATABASE_URL (only for reset), SENTINEL_WEB_URL (for the link).
`fetch` needs network access; `run` works offline from the fetched files.
Exit code: 0 ok, 1 error, 3 no change found (nothing created).
"""
from __future__ import annotations

import argparse
import json
import logging
import os
import sys
from pathlib import Path

from . import config, demo, fetch
from .change import GridMismatch

ROOT = Path(__file__).resolve().parents[2]


def main(argv=None) -> int:
    p = argparse.ArgumentParser(prog="sentinel_demo", description=__doc__,
                                formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest="cmd", required=True)
    f = sub.add_parser("fetch")
    f.add_argument("--source", choices=["earth-search", "cdse", "synthetic"], required=True)
    f.add_argument("--before", default=config.DEFAULT_BEFORE)
    f.add_argument("--after", default=config.DEFAULT_AFTER)
    r = sub.add_parser("run")
    r.add_argument("--reset", action="store_true", help="first delete this scenario's demo zones and events")
    sub.add_parser("reset")
    args = p.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")

    data_dir = Path(os.environ.get("SENTINEL_DATA_DIR") or ROOT / "demo" / "sentinel2")
    try:
        if args.cmd == "fetch":
            data_dir.mkdir(parents=True, exist_ok=True)
            fetcher = {"earth-search": lambda: fetch.fetch_earth_search(data_dir, args.before, args.after),
                       "cdse": lambda: fetch.fetch_cdse(data_dir, args.before, args.after),
                       "synthetic": lambda: fetch.fetch_synthetic(data_dir)}[args.source]
            manifest = fetcher()
            print(json.dumps({"source": manifest["source"], "scenes": [s["id"] for s in manifest["scenes"]],
                              "dir": str(data_dir)}))
            return 0
        if args.cmd == "reset" or args.reset:
            url = os.environ.get("SENTINEL_DATABASE_URL")
            if not url:
                raise demo.DemoError("reset needs SENTINEL_DATABASE_URL.")
            print(json.dumps(demo.reset(url)))
            if args.cmd == "reset":
                return 0
        result = demo.run(
            data_dir,
            api_url=os.environ.get("API_URL", "http://localhost:8080"),
            fixture_path=Path(os.environ.get("SENTINEL_FIXTURE") or ROOT / "contracts" / "fixtures" / "mock_v2.json"),
            web_url=os.environ.get("SENTINEL_WEB_URL", "http://localhost:3000"),
        )
        print(json.dumps(result, ensure_ascii=False))
        return 0
    except demo.DemoError as e:
        print(f"sentinel-demo: {e}", file=sys.stderr)
        return 3 if "no snow change" in str(e) else 1
    except GridMismatch as e:
        print(f"sentinel-demo: rasters are not on one grid: {e}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
