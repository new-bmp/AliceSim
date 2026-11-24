import concurrent.futures
import http.client
import json
import os
import tempfile
import threading
import unittest
from datetime import datetime
from pathlib import Path
from unittest.mock import patch

import cloud_accounts
from cloud_accounts import AccountError, Accounts
import learning_service
import server


class AccountTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.now = datetime.fromisoformat("2026-11-22T23:59:30+08:00").timestamp()
        self.store = Accounts(Path(self.temp.name) / "accounts.db", clock=lambda: self.now)
        self.token = self.store.register("Student_1", "independent-password", "1.1.1.1")
        self.user = self.store.user(self.token)

    def test_password_and_session_are_not_stored_in_plaintext(self):
        with self.store.connect() as db:
            data = json.dumps([tuple(r) for r in db.execute("SELECT * FROM users")])
            data += json.dumps([tuple(r) for r in db.execute("SELECT * FROM sessions")])
        self.assertNotIn("independent-password", data)
        self.assertNotIn(self.token, data)
        self.assertEqual(self.user["username"], "student_1")
        self.assertIsNone(self.store.user("forged-session-token-value"))

    def test_fifteenth_succeeds_sixteenth_rejected_and_restart_preserves_usage(self):
        for _ in range(15):
            ticket = self.store.reserve(self.user["id"])
            self.store.finish(ticket, True)
        with self.assertRaises(AccountError) as caught:
            self.store.reserve(self.user["id"])
        self.assertEqual(caught.exception.code, "AI_DAILY_LIMIT")
        restarted = Accounts(self.store.path, clock=lambda: self.now)
        self.assertEqual(restarted.quota(self.user["id"])["remaining"], 0)
        self.assertEqual(restarted.user(self.token), self.user)

    def test_failure_refunds_and_finish_is_idempotent(self):
        ticket = self.store.reserve(self.user["id"])
        self.assertEqual(self.store.quota(self.user["id"])["remaining"], 14)
        self.store.finish(ticket, False)
        self.store.finish(ticket, True)
        self.assertEqual(self.store.quota(self.user["id"])["remaining"], 15)

    def test_beijing_midnight_resets_without_moving_previous_request_into_new_day(self):
        ticket = self.store.reserve(self.user["id"])
        self.now += 60
        self.store.finish(ticket, True)
        self.assertEqual(self.store.quota(self.user["id"])["remaining"], 15)
        self.assertEqual(self.store.quota(self.user["id"])["resetsAt"], "2026-11-24T00:00:00+08:00")

    def test_parallel_requests_cannot_bypass_quota(self):
        for _ in range(14):
            self.store.finish(self.store.reserve(self.user["id"]), True)
        def attempt(_):
            try:
                return self.store.reserve(self.user["id"])
            except AccountError:
                return None
        with concurrent.futures.ThreadPoolExecutor(max_workers=8) as executor:
            tickets = list(executor.map(attempt, range(8)))
        self.assertEqual(sum(t is not None for t in tickets), 1)
        self.assertEqual(self.store.quota(self.user["id"])["remaining"], 0)

    def test_accounts_and_sessions_are_independent(self):
        other_token = self.store.register("Student_2", "other-password-123", "1.1.1.1")
        other = self.store.user(other_token)
        self.store.finish(self.store.reserve(self.user["id"]), True)
        self.assertEqual(self.store.quota(other["id"])["remaining"], 15)
        self.store.logout(self.token)
        self.assertIsNone(self.store.user(self.token))
        self.assertIsNotNone(self.store.user(other_token))
        renewed = self.store.login("STUDENT_1", "independent-password", "1.1.1.1")
        self.assertEqual(self.store.quota(self.store.user(renewed)["id"])["remaining"], 14)

    def test_expiration_and_crash_reservation_recovery(self):
        self.store.reserve(self.user["id"])
        self.now += 301
        self.assertEqual(self.store.quota(self.user["id"])["remaining"], 15)
        self.store.reserve(self.user["id"])
        self.now += cloud_accounts.SESSION_SECONDS
        self.assertIsNone(self.store.user(self.token))

    def test_invalid_and_duplicate_registration(self):
        with self.assertRaises(AccountError):
            self.store.register("Student_1", "password-other", "1.1.1.1")
        with self.assertRaises(AccountError):
            self.store.register("<script>", "password-other", "1.1.1.1")
        with self.assertRaises(AccountError):
            self.store.login("Student_1", "bad", "1.1.1.1")


class CloudHTTPTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.environment = patch.dict(os.environ, {"ALICESIM_CLOUD": "1", "ALICESIM_DATA_DIR": self.temp.name,
            "ALICESIM_COOKIE_SECURE": "0", "ALICESIM_CONFIG_DIR": self.temp.name, "ALICESIM_AI_URL": "https://example.com/chat/completions",
            "ALICESIM_AI_MODEL": "test", "ALICESIM_AI_KEY": "secret-test-value"})
        self.environment.start()
        self.addCleanup(self.environment.stop)
        self.httpd = server.create_http_server("127.0.0.1", 0, 0)
        self.origin = f"http://127.0.0.1:{self.httpd.server_port}"
        os.environ["ALICESIM_PUBLIC_ORIGIN"] = self.origin
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.thread.start()
        self.addCleanup(self.stop)

    def stop(self):
        self.httpd.shutdown()
        self.httpd.server_close()
        self.thread.join(3)

    def request(self, path, body=None, cookie="", origin=None):
        conn = http.client.HTTPConnection("127.0.0.1", self.httpd.server_port, timeout=5)
        headers = {"Content-Type": "application/json", "Origin": self.origin if origin is None else origin, "Cookie": cookie}
        conn.request("POST" if body is not None else "GET", path, json.dumps(body) if body is not None else None, headers)
        response = conn.getresponse()
        result = response.status, dict(response.getheaders()), json.loads(response.read())
        conn.close()
        return result

    def register(self):
        status, headers, result = self.request("/api/account/register", {"username": "student", "password": "password-example"})
        self.assertEqual(status, 200, result)
        self.assertIn("HttpOnly", headers["Set-Cookie"])
        self.assertIn("SameSite=Strict", headers["Set-Cookie"])
        return headers["Set-Cookie"].split(";", 1)[0]

    def test_login_is_required_and_csrf_is_rejected(self):
        status, _, _ = self.request("/api/learning/respond", {"question": "hello", "context": {"revision": "v1"}})
        self.assertEqual(status, 401)
        status, _, _ = self.request("/api/account/register", {"username": "student", "password": "password-example"}, origin="https://evil.example")
        self.assertEqual(status, 403)
        cookie = self.register()
        self.assertEqual(self.request("/api/clang-check", {"code": "int main(void){return 0;}"}, cookie, origin="")[0], 403)
        self.assertEqual(self.request("/api/account", cookie=cookie)[2]["quota"]["remaining"], 15)

    def test_upstream_failure_refunded_and_all_modes_share_quota(self):
        cookie = self.register()
        payload = {"question": "hello", "context": {"revision": "v1"}}
        with patch.object(learning_service, "respond", side_effect=learning_service.LearningError("AI_BUSY", "busy", 429)):
            self.assertEqual(self.request("/api/learning/respond", payload, cookie)[0], 429)
        self.assertEqual(self.request("/api/account", cookie=cookie)[2]["quota"]["remaining"], 15)
        with patch.object(learning_service, "respond", return_value={"ok": True, "guidance": {"message": "ok"}, "revision": "v1"}) as upstream:
            for i in range(15):
                payload["mode"] = ["ask", "handout", "coach"][i % 3]
                self.assertEqual(self.request("/api/learning/respond", payload, cookie)[0], 200)
            status, _, result = self.request("/api/learning/respond", payload, cookie)
            self.assertEqual(status, 429)
            self.assertEqual(result["code"], "AI_DAILY_LIMIT")
            self.assertEqual(upstream.call_count, 15)

    def test_configuration_is_locked_and_logout_invalidates_cookie(self):
        cookie = self.register()
        self.assertEqual(self.request("/api/learning/config", cookie=cookie)[0], 403)
        self.assertEqual(self.request("/api/learning/test", {}, cookie)[0], 403)
        self.assertNotIn("secret-test-value", json.dumps(self.request("/api/learning/status", cookie=cookie)))
        self.assertEqual(self.request("/api/account/logout", {}, cookie)[0], 200)
        self.assertFalse(self.request("/api/account", cookie=cookie)[2]["authenticated"])

    def test_malformed_question_does_not_use_quota(self):
        cookie = self.register()
        self.assertEqual(self.request("/api/learning/respond", {"question": "", "context": {}}, cookie)[0], 400)
        self.assertEqual(self.request("/api/account", cookie=cookie)[2]["quota"]["remaining"], 15)


if __name__ == "__main__":
    unittest.main()
