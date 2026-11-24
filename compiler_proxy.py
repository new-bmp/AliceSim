"""Relay authenticated build requests to a separate, secret-free Unix user."""
import http.client
import json
from urllib.parse import urlsplit


def forward(origin, path, payload):
    target = urlsplit(origin)
    if target.scheme != "http" or target.hostname not in {"127.0.0.1", "::1"} or target.path not in {"", "/"}:
        raise ValueError("Compiler service must use a loopback HTTP address")
    connection = http.client.HTTPConnection(target.hostname, target.port, timeout=80)
    try:
        connection.request("POST", path, json.dumps(payload, ensure_ascii=False).encode("utf-8"), {"Content-Type": "application/json"})
        response = connection.getresponse()
        data = response.read(64 * 1024 * 1024 + 1)
        if len(data) > 64 * 1024 * 1024:
            raise ValueError("Compiler response exceeds the size limit")
        result = json.loads(data)
        if not isinstance(result, dict):
            raise ValueError("Invalid compiler response")
        return result, response.status
    finally:
        connection.close()
