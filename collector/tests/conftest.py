import importlib.util
import json
import os
import socket
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest

COLLECTOR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(COLLECTOR))
CONTRACTS = COLLECTOR.parent / "contracts"
# External acoustic analyzer checkout, never copied into this repository.
ANALYZER_DIR = Path(os.getenv("SENSOR_ANALYSIS_DIR") or COLLECTOR.parents[1] / "sensor-analysis").resolve()


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class FakeIngestApi:
    """Minimal stand-in for POST /ingest/messages with the same key semantics as Cassini.Api."""

    def __init__(self, port: int | None = None):
        self.port = port or free_port()
        self.stored: dict[tuple, dict] = {}
        self.requests: list[dict] = []
        self.fail_next: list[int] = []  # status codes to return before handling normally
        self.lock = threading.Lock()
        api = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_POST(self):
                body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                with api.lock:
                    api.requests.append(body)
                    if api.fail_next:
                        return self._reply(api.fail_next.pop(0), {"detail": "injected"})
                    if self.path != "/ingest/messages":
                        return self._reply(404, {})
                    key = (body["sourceSystem"], body["simulated"], body["deviceExternalId"], body["asset"], body["platformAt"])
                    if key not in api.stored:
                        api.stored[key] = body
                        return self._reply(201, {"rawMessageId": str(len(api.stored)), "outcome": "created"})
                    same = api.stored[key]["rawPayload"] == body["rawPayload"]
                    return self._reply(200 if same else 409, {"outcome": "duplicate"} if same else {"detail": "conflict"})

            def _reply(self, status, obj):
                data = json.dumps(obj).encode()
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

        self.server = ThreadingHTTPServer(("127.0.0.1", self.port), Handler)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)

    @property
    def url(self) -> str:
        return f"http://127.0.0.1:{self.port}"

    def __enter__(self):
        self.thread.start()
        return self

    def __exit__(self, *exc):
        self.server.shutdown()
        self.server.server_close()


@pytest.fixture(scope="session")
def external_features():
    """extract_features of the external analyzer, or an explicit skip when its checkout is missing.

    The module is loaded from its file (src/<package>/processing/features.py) and is never installed."""
    found = sorted(ANALYZER_DIR.glob("src/*/processing/features.py"))
    if len(found) != 1:
        pytest.skip(f"external analyzer not found at {ANALYZER_DIR} (set SENSOR_ANALYSIS_DIR): analyzer tests skipped")
    spec = importlib.util.spec_from_file_location("external_analyzer_features", found[0])
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.extract_features


@pytest.fixture
def fake_api():
    with FakeIngestApi() as api:
        yield api
