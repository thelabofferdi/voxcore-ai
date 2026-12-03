import base64
import hashlib
import hmac
import os
from datetime import datetime, timedelta, timezone

import jwt

from .config import get_settings


def hash_password(password: str) -> str:
    salt = os.urandom(16)
    dk = hashlib.scrypt(password.encode(), salt=salt, n=2**14, r=8, p=1)
    return "scrypt$" + base64.b64encode(salt).decode() + "$" + base64.b64encode(dk).decode()


def verify_password(password: str, stored: str) -> bool:
    try:
        _, salt_b64, dk_b64 = stored.split("$")
        salt, dk = base64.b64decode(salt_b64), base64.b64decode(dk_b64)
        test = hashlib.scrypt(password.encode(), salt=salt, n=2**14, r=8, p=1)
        return hmac.compare_digest(dk, test)
    except Exception:
        return False


def make_token(user_id: str, tenant_id: str) -> str:
    s = get_settings()
    exp = datetime.now(timezone.utc) + timedelta(hours=s.token_ttl_hours)
    return jwt.encode({"sub": user_id, "tid": tenant_id, "exp": exp}, s.secret_key, algorithm="HS256")


def read_token(token: str) -> dict | None:
    try:
        return jwt.decode(token, get_settings().secret_key, algorithms=["HS256"])
    except jwt.PyJWTError:
        return None


def make_scoped_token(tenant_id: str, scope: str, minutes: int = 15) -> str:
    """Short-lived token for <img src> / downloads, which cannot send an Authorization header."""
    s = get_settings()
    return jwt.encode({"tid": tenant_id, "scope": scope, "exp": datetime.now(timezone.utc) + timedelta(minutes=minutes)}, s.secret_key, algorithm="HS256")
