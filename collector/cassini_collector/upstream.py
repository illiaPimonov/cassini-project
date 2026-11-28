"""Unchanged cassini-client code, imported from its checkout.

CASSINI_CLIENT_DIR points at the checkout (default: ../cassini-client next to cassini-project).
The collector never edits those files; it only calls decoder.py and att_client.py.
"""
from __future__ import annotations

import os
import sys
from pathlib import Path

CLIENT_DIR = Path(os.getenv("CASSINI_CLIENT_DIR") or Path(__file__).resolve().parents[3] / "cassini-client").resolve()

if not (CLIENT_DIR / "decoder.py").is_file():
    raise ImportError(f"cassini-client checkout not found at {CLIENT_DIR}; set CASSINI_CLIENT_DIR")
if str(CLIENT_DIR) not in sys.path:
    sys.path.insert(0, str(CLIENT_DIR))

import att_client  # noqa: E402
import db as client_db  # noqa: E402
import decoder  # noqa: E402

split_message = att_client.split_message
mock_codes = att_client.mock_codes
iso = client_db.iso
parse_ts = client_db.parse_ts
PAYLOAD_FORMATS = client_db.PAYLOAD_FORMATS
