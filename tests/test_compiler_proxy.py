import json
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from compiler_proxy import forward


class CompilerProxyTests(unittest.TestCase):
    def test_preserves_payload_and_compiler_errors(self):
        captured = []
        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                captured.append((self.path, json.loads(self.rfile.read(int(self.headers["Content-Length"])))))
                data = json.dumps({"diagnostics": [{"severity": "error", "message": "syntax"}]}).encode()
                self.send_response(400)
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)
            def log_message(self, *_):
                pass
        httpd = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        thread = threading.Thread(target=httpd.serve_forever, daemon=True)
        thread.start()
        try:
            payload = {"files": {"main.c": "int main(void) {}"}}
            result, status = forward(f"http://127.0.0.1:{httpd.server_port}", "/api/clang-check", payload)
            self.assertEqual(status, 400)
            self.assertEqual(result["diagnostics"][0]["message"], "syntax")
            self.assertEqual(captured, [("/api/clang-check", payload)])
        finally:
            httpd.shutdown()
            httpd.server_close()
            thread.join(3)

    def test_only_loopback_destinations_allowed(self):
        with self.assertRaises(ValueError):
            forward("https://example.com", "/api/clang-check", {})


if __name__ == "__main__":
    unittest.main()
