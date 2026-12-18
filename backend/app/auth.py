"""Authentication and security utilities for MyTube Admin Dashboard."""

import base64
import hashlib
import hmac
import os
import secrets
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import jwt
from dotenv import load_dotenv
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

# Load backend/.env if present (never overrides explicit environment variables)
BACKEND_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BACKEND_DIR / ".env", override=False)

bearer_scheme = HTTPBearer(auto_error=False)
PBKDF2_ITERATIONS = 200_000


def get_jwt_secret() -> str:
    secret = os.getenv("JWT_SECRET_KEY", "").strip()
    if not secret or secret.startswith("replace_with"):
        if os.getenv("APP_ENV", "development").lower() == "production":
            raise RuntimeError("JWT_SECRET_KEY must be configured in production.")
        # Ephemeral dev-only fallback secret so local tests work without leaking a static secret
        if not hasattr(get_jwt_secret, "_dev_secret"):
            get_jwt_secret._dev_secret = secrets.token_urlsafe(32)
        return get_jwt_secret._dev_secret
    return secret


def hash_password(password: str, salt: bytes | None = None) -> str:
    """Create a salted PBKDF2-SHA256 hash formatted as pbkdf2_sha256$iterations$salt$hash."""
    raw_salt = salt or secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), raw_salt, PBKDF2_ITERATIONS)
    salt_b64 = base64.b64encode(raw_salt).decode("ascii")
    hash_b64 = base64.b64encode(digest).decode("ascii")
    return f"pbkdf2_sha256${PBKDF2_ITERATIONS}${salt_b64}${hash_b64}"


def verify_password(plain_password: str, stored_hash: str) -> bool:
    """Verify a password against a PBKDF2-SHA256 hash string."""
    if not stored_hash:
        return False
    parts = stored_hash.split("$")
    if len(parts) != 4 or parts[0] != "pbkdf2_sha256":
        return False
    try:
        iterations = int(parts[1])
        salt = base64.b64decode(parts[2].encode("ascii"))
        expected_digest = base64.b64decode(parts[3].encode("ascii"))
    except (ValueError, TypeError):
        return False

    computed = hashlib.pbkdf2_hmac("sha256", plain_password.encode("utf-8"), salt, iterations)
    return hmac.compare_digest(computed, expected_digest)


def authenticate_admin(username: str, password: str) -> bool:
    expected_user = os.getenv("ADMIN_USERNAME", "admin").strip()
    stored_hash = os.getenv("ADMIN_PASSWORD_HASH", "").strip()

    if not stored_hash or stored_hash.startswith("replace_with"):
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Admin password is not configured on the server. Set ADMIN_PASSWORD_HASH in .env.",
        )

    user_ok = hmac.compare_digest(username.strip(), expected_user)
    pass_ok = verify_password(password, stored_hash)
    return user_ok and pass_ok


def create_access_token(username: str) -> tuple[str, int]:
    expire_minutes = int(os.getenv("JWT_EXPIRE_MINUTES", "120"))
    now = datetime.now(timezone.utc)
    payload: dict[str, Any] = {
        "sub": username,
        "role": "admin",
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(minutes=expire_minutes)).timestamp()),
    }
    token = jwt.encode(payload, get_jwt_secret(), algorithm="HS256")
    return token, expire_minutes


def get_current_admin(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
) -> str:
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing or invalid Authorization header.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    try:
        payload = jwt.decode(credentials.credentials, get_jwt_secret(), algorithms=["HS256"])
        username = payload.get("sub")
        if not username or payload.get("role") != "admin":
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid admin token.")
        return str(username)
    except jwt.ExpiredSignatureError as exc:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Session expired. Please sign in again.") from exc
    except jwt.InvalidTokenError as exc:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid authentication token.") from exc


def is_private_library() -> bool:
    return os.getenv("PRIVATE_LIBRARY", "false").strip().lower() in ("1", "true", "yes")


def require_read_access(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
) -> str | None:
    """Require admin JWT on read endpoints when PRIVATE_LIBRARY is enabled."""
    if not is_private_library():
        return None
    return get_current_admin(credentials)


if __name__ == "__main__":
    import getpass

    pwd = getpass.getpass("Enter new MyTube admin password: ")
    print("\nCopy this into backend/.env as ADMIN_PASSWORD_HASH:\n")
    print(f"ADMIN_PASSWORD_HASH={hash_password(pwd)}")
