"""Hosted-only HTTP guard; model keys never pass through student APIs."""
import json
import os
from http.cookies import CookieError, SimpleCookie
from urllib.parse import urlsplit

from cloud_accounts import AccountError, SESSION_SECONDS, enabled, store

COOKIE = "alicesim_session"


def token(handler):
    try:
        cookie = SimpleCookie(handler.headers.get("Cookie", ""))
        return cookie[COOKIE].value if COOKIE in cookie else ""
    except CookieError:
        return ""


def account(handler):
    user = store().user(token(handler))
    return {"cloud": True, "authenticated": bool(user), "user": {"username": user["username"]} if user else None,
            "quota": store().quota(user["id"]) if user else None, "dailyLimit": store().daily_limit}


def check_origin(handler):
    expected = os.environ.get("ALICESIM_PUBLIC_ORIGIN", "").rstrip("/")
    if not expected or handler.headers.get("Origin", "").rstrip("/") != expected:
        raise AccountError("ACCOUNT_ORIGIN_DENIED", "请从 AliceSIM 页面发起请求。", 403)
    if handler.headers.get_content_type() != "application/json":
        raise AccountError("ACCOUNT_CONTENT_TYPE", "请求必须使用 JSON。", 415)


def client_ip(handler):
    # Only the loopback reverse proxy may supply the real client address.
    return handler.headers.get("X-Real-IP", handler.client_address[0]) if handler.client_address[0] in {"127.0.0.1", "::1"} else handler.client_address[0]


def dispatch(handler):
    if not enabled():
        if handler.path == "/api/account":
            handler.send_json({"cloud": False, "authenticated": False})
            return True
        return False
    path = urlsplit(handler.path).path
    try:
        if path in {"/api/learning/config", "/api/learning/test"}:
            raise AccountError("AI_MANAGED_BY_PLATFORM", "模型由平台统一提供，无需填写密钥。", 403)
        if path.startswith("/api/account"):
            if handler.command == "GET" and path == "/api/account":
                handler.send_json(account(handler))
                return True
            if handler.command != "POST" or path not in {"/api/account/register", "/api/account/login", "/api/account/logout"}:
                raise AccountError("ACCOUNT_NOT_FOUND", "账户接口不存在。", 404)
            check_origin(handler)
            try:
                length = int(handler.headers.get("Content-Length", "0"))
                if not 0 < length <= 8192:
                    raise ValueError()
                payload = json.loads(handler.rfile.read(length).decode("utf-8"))
                if not isinstance(payload, dict):
                    raise ValueError()
            except (ValueError, UnicodeDecodeError):
                raise AccountError("ACCOUNT_BAD_REQUEST", "账户请求无效或过大。") from None
            secure = os.environ.get("ALICESIM_COOKIE_SECURE", "1") != "0"
            suffix = "; Path=/; HttpOnly; SameSite=Strict" + ("; Secure" if secure else "")
            if path.endswith("/logout"):
                store().logout(token(handler))
                handler.extra_headers = {"Set-Cookie": COOKIE + "=; Max-Age=0" + suffix}
                handler.send_json({"ok": True, "cloud": True, "authenticated": False})
                return True
            action = store().register if path.endswith("/register") else store().login
            session = action(payload.get("username"), payload.get("password"), client_ip(handler))
            handler.extra_headers = {"Set-Cookie": COOKIE + "=" + session + "; Max-Age=" + str(SESSION_SECONDS) + suffix}
            handler.send_json({"ok": True, "cloud": True})
            return True
        if path.startswith("/api/") and path not in {"/api/health", "/api/learning/status"}:
            user = store().user(token(handler))
            if not user:
                raise AccountError("ACCOUNT_LOGIN_REQUIRED", "登录后即可使用云端编译和 AI 助教，每天可提问 15 次。", 401)
            handler.cloud_user = user
            if handler.command == "POST":
                check_origin(handler)
        return False
    except AccountError as exc:
        handler.send_json({"ok": False, "code": exc.code, "detail": str(exc)}, status=exc.status)
        return True
