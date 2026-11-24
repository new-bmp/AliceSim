"""Optional hosted accounts and durable, atomic daily AI quotas.

Local installations keep their existing behavior. Hosted mode stores credentials
and usage outside the served tree and never trusts a client-supplied user ID.
"""
from __future__ import annotations

import hashlib
import hmac
import os
import re
import secrets
import sqlite3
import threading
import time
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path

CST = timezone(timedelta(hours=8))
SESSION_SECONDS = 7 * 86400
PENDING_SECONDS = 300


class AccountError(Exception):
    def __init__(self, code, detail, status=400):
        super().__init__(detail)
        self.code, self.status = code, status


def enabled():
    return os.environ.get("ALICESIM_CLOUD", "").lower() in {"1", "true", "yes"}


class Accounts:
    def __init__(self, path, daily_limit=15, clock=time.time):
        self.path, self.daily_limit, self.clock = Path(path), daily_limit, clock
        self.path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        with self.connect() as db:
            db.execute("PRAGMA journal_mode=WAL")
            db.executescript("""
                CREATE TABLE IF NOT EXISTS users (
                    id INTEGER PRIMARY KEY, username TEXT NOT NULL UNIQUE,
                    salt TEXT NOT NULL, password_hash TEXT NOT NULL, created REAL NOT NULL
                );
                CREATE TABLE IF NOT EXISTS sessions (
                    token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), expires REAL NOT NULL
                );
                CREATE TABLE IF NOT EXISTS requests (
                    id TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id),
                    day TEXT NOT NULL, state TEXT NOT NULL, created REAL NOT NULL
                );
                CREATE INDEX IF NOT EXISTS request_usage ON requests(user_id, day, state);
                CREATE TABLE IF NOT EXISTS rate_limits (
                    bucket TEXT PRIMARY KEY, count INTEGER NOT NULL, expires REAL NOT NULL
                );
            """)
        if os.name != "nt":
            self.path.chmod(0o600)

    @contextmanager
    def connect(self):
        db = sqlite3.connect(self.path, timeout=10)
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA foreign_keys=ON")
        try:
            with db:
                yield db
        finally:
            db.close()

    @staticmethod
    def password_hash(password, salt):
        return hashlib.scrypt(password.encode(), salt=bytes.fromhex(salt), n=16384, r=8, p=1, dklen=32).hex()

    def rate_limit(self, category, identity, maximum, seconds):
        now = self.clock()
        identity = hashlib.sha256(str(identity).encode()).hexdigest()
        bucket = category + ":" + identity
        with self.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            db.execute("DELETE FROM rate_limits WHERE expires<=?", (now,))
            row = db.execute("SELECT count FROM rate_limits WHERE bucket=?", (bucket,)).fetchone()
            if row and row["count"] >= maximum:
                raise AccountError("ACCOUNT_RATE_LIMIT", "操作过于频繁，请稍后再试。", 429)
            db.execute("INSERT INTO rate_limits VALUES (?,1,?) ON CONFLICT(bucket) DO UPDATE SET count=count+1", (bucket, now + seconds))

    def register(self, username, password, ip):
        self.rate_limit("register", ip, 5, 3600)
        if not isinstance(username, str) or not re.fullmatch(r"[A-Za-z0-9_]{3,24}", username):
            raise AccountError("ACCOUNT_BAD_USERNAME", "用户名请使用 3–24 位字母、数字或下划线。")
        if not isinstance(password, str) or not 10 <= len(password) <= 128:
            raise AccountError("ACCOUNT_BAD_PASSWORD", "密码长度需为 10–128 位。")
        salt = secrets.token_hex(16)
        password_hash = self.password_hash(password, salt)
        try:
            with self.connect() as db:
                user_id = db.execute("INSERT INTO users(username,salt,password_hash,created) VALUES (?,?,?,?)",
                                     (username.lower(), salt, password_hash, self.clock())).lastrowid
        except sqlite3.IntegrityError:
            raise AccountError("ACCOUNT_EXISTS", "这个用户名已被使用，请换一个。", 409) from None
        return self.new_session(user_id)

    def login(self, username, password, ip):
        self.rate_limit("login", ip, 12, 60)
        if not isinstance(username, str) or not isinstance(password, str) or len(username) > 24 or len(password) > 128:
            raise AccountError("ACCOUNT_LOGIN_FAILED", "用户名或密码不正确。", 401)
        with self.connect() as db:
            row = db.execute("SELECT * FROM users WHERE username=?", (username.lower(),)).fetchone()
        salt = row["salt"] if row else "0" * 32
        actual = self.password_hash(password, salt)
        if not row or not hmac.compare_digest(actual, row["password_hash"]):
            raise AccountError("ACCOUNT_LOGIN_FAILED", "用户名或密码不正确。", 401)
        return self.new_session(row["id"])

    def new_session(self, user_id):
        token = secrets.token_urlsafe(32)
        with self.connect() as db:
            db.execute("DELETE FROM sessions WHERE expires<=?", (self.clock(),))
            db.execute("INSERT INTO sessions VALUES (?,?,?)", (hashlib.sha256(token.encode()).hexdigest(), user_id, self.clock() + SESSION_SECONDS))
        return token

    def user(self, token):
        if not isinstance(token, str) or not 20 <= len(token) <= 128:
            return None
        with self.connect() as db:
            row = db.execute("SELECT u.id,u.username FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires>?",
                             (hashlib.sha256(token.encode()).hexdigest(), self.clock())).fetchone()
        return dict(row) if row else None

    def logout(self, token):
        with self.connect() as db:
            db.execute("DELETE FROM sessions WHERE token_hash=?", (hashlib.sha256(token.encode()).hexdigest(),))

    def day(self):
        return datetime.fromtimestamp(self.clock(), CST).date().isoformat()

    def quota(self, user_id):
        now = self.clock()
        with self.connect() as db:
            used = db.execute("SELECT COUNT(*) FROM requests WHERE user_id=? AND day=? AND (state='success' OR (state='pending' AND created>?))",
                              (user_id, self.day(), now - PENDING_SECONDS)).fetchone()[0]
        midnight = datetime.fromtimestamp(now, CST).replace(hour=0, minute=0, second=0, microsecond=0) + timedelta(days=1)
        return {"limit": self.daily_limit, "used": used, "remaining": max(0, self.daily_limit - used), "resetsAt": midnight.isoformat(), "timezone": "Asia/Shanghai"}

    def reserve(self, user_id):
        now, day = self.clock(), self.day()
        with self.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            db.execute("UPDATE requests SET state='failed' WHERE state='pending' AND created<=?", (now - PENDING_SECONDS,))
            used = db.execute("SELECT COUNT(*) FROM requests WHERE user_id=? AND day=? AND state IN ('pending','success')", (user_id, day)).fetchone()[0]
            if used >= self.daily_limit:
                raise AccountError("AI_DAILY_LIMIT", f"今天的 {self.daily_limit} 次提问已用完，北京时间明天零点恢复。", 429)
            if db.execute("SELECT 1 FROM requests WHERE user_id=? AND state='pending'", (user_id,)).fetchone():
                raise AccountError("AI_REQUEST_PENDING", "上一个问题还在回答中，请稍等。", 409)
            request_id = secrets.token_hex(16)
            db.execute("INSERT INTO requests VALUES (?,?,?,'pending',?)", (request_id, user_id, day, now))
        return request_id

    def finish(self, request_id, success):
        with self.connect() as db:
            db.execute("UPDATE requests SET state=? WHERE id=? AND state='pending'", ("success" if success else "failed", request_id))


_lock = threading.Lock()
_store = None


def store():
    global _store
    with _lock:
        path = Path(os.environ.get("ALICESIM_DATA_DIR", str(Path.home() / ".local/share/alicesim"))) / "accounts.sqlite3"
        if _store is None or _store.path != path:
            _store = Accounts(path, int(os.environ.get("ALICESIM_DAILY_QUESTIONS", "15")))
        return _store
