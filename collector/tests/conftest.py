import json
import socket
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest

COLLECTOR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(COLLECTOR))
CONTRACTS = COLLECTOR.parent / "contracts"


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
                    if not same:
                        return self._reply(409, {"detail": "conflict"})
                    old = (api.stored[key].get("acousticAnalysis") or {}).get("analyzerVersion", 0)
                    new = (body.get("acousticAnalysis") or {}).get("analyzerVersion", 0)
                    if new > old:  # same rule as Cassini.Api: only a newer analysis result is written
                        api.stored[key] = body
                        return self._reply(200, {"outcome": "analysis_updated"})
                    return self._reply(200, {"outcome": "duplicate"})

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
    """extract_features of the external analyzer, or an explicit skip when its checkout is missing."""
    from cassini_collector import analysis

    extract = analysis.load_extractor()
    if extract is None:
        pytest.skip(f"external analyzer not found at {analysis.ANALYZER_DIR} (set SENSOR_ANALYSIS_DIR): "
                    "analyzer tests skipped")
    return extract


@pytest.fixture
def fake_api():
    with FakeIngestApi() as api:
        yield api
