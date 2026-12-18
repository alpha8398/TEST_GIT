"""Automated unit and integration tests for MyTube backend, GitHub sync, and Telegram bot."""

import base64
import json
import sys
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import httpx
import pytest
from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND_DIR))

from app.auth import hash_password, verify_password  # noqa: E402
from app.github_repo import GitHubConflictError, GitHubRateLimitError, RepoStorage  # noqa: E402
from app.main import app, get_video_service  # noqa: E402
from app.video_service import VideoService, VideoValidationError, detect_video_source  # noqa: E402
import bot  # noqa: E402


@pytest.fixture()
def isolated_workspace(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """Create an isolated temporary copy of data/*.json and configure admin credentials."""
    data_dir = tmp_path / "data"
    data_dir.mkdir(parents=True)

    (data_dir / "categories.json").write_text(
        json.dumps(
            {
                "version": 1,
                "updated_at": "2026-12-17T00:00:00Z",
                "categories": [
                    {"id": "all", "name": "All", "slug": "all", "is_system": True},
                    {"id": "tutorials", "name": "Tutorials", "slug": "tutorials", "is_system": False},
                    {"id": "tech", "name": "Technology", "slug": "tech", "is_system": False},
                ],
            }
        ),
        encoding="utf-8",
    )

    (data_dir / "videos.json").write_text(
        json.dumps(
            {
                "version": 1,
                "updated_at": "2026-12-17T00:00:00Z",
                "videos": [
                    {
                        "id": "vid_seed_1",
                        "title": "Python FastAPI Tutorial",
                        "description": "Learn FastAPI basics",
                        "url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
                        "platform": "youtube",
                        "source_id": "dQw4w9WgXcQ",
                        "thumbnail": "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
                        "category": "tutorials",
                        "tags": ["python", "fastapi", "api"],
                        "duration": "10:00",
                        "created_at": "2026-12-15T10:00:00Z",
                        "updated_at": "2026-12-15T10:00:00Z",
                    },
                    {
                        "id": "vid_seed_2",
                        "title": "Advanced FastAPI Patterns",
                        "description": "Dependencies and Pydantic",
                        "url": "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4",
                        "platform": "mp4",
                        "source_id": "BigBuckBunny.mp4",
                        "thumbnail": "",
                        "category": "tutorials",
                        "tags": ["python", "fastapi"],
                        "duration": "09:56",
                        "created_at": "2026-12-16T10:00:00Z",
                        "updated_at": "2026-12-16T10:00:00Z",
                    },
                ],
            }
        ),
        encoding="utf-8",
    )

    monkeypatch.setenv("ADMIN_USERNAME", "admin")
    monkeypatch.setenv("ADMIN_PASSWORD_HASH", hash_password("SecretPass123!"))
    monkeypatch.setenv("JWT_SECRET_KEY", "test-only-super-secret-jwt-signing-key-32bytes")
    monkeypatch.setenv("GITHUB_TOKEN", "")
    monkeypatch.setenv("TELEGRAM_AUTHORIZED_USER_IDS", "111222333")
    monkeypatch.setenv("PRIVATE_LIBRARY", "false")

    storage = RepoStorage(project_root=tmp_path)
    service = VideoService(storage=storage)
    app.dependency_overrides[get_video_service] = lambda: service
    yield tmp_path
    app.dependency_overrides.clear()


def test_url_detection_and_ssrf_validation() -> None:
    assert detect_video_source("https://www.youtube.com/watch?v=YE7VzlLtp-4")[0:2] == ("youtube", "YE7VzlLtp-4")
    assert detect_video_source("https://youtu.be/YE7VzlLtp-4")[0:2] == ("youtube", "YE7VzlLtp-4")
    assert detect_video_source("https://www.youtube.com/shorts/YE7VzlLtp-4")[0:2] == ("youtube", "YE7VzlLtp-4")
    assert detect_video_source("https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWx/view")[0:2] == (
        "gdrive",
        "1AbCdEfGhIjKlMnOpQrStUvWx",
    )
    assert detect_video_source("https://vimeo.com/1084537")[0:2] == ("vimeo", "1084537")
    assert detect_video_source("https://cdn.example.com/media/clip.mp4")[0:2] == ("mp4", "clip.mp4")

    with pytest.raises(VideoValidationError):
        detect_video_source("http://127.0.0.1:8000/secret.mp4")

    with pytest.raises(VideoValidationError):
        detect_video_source("https://unknown-video-host.example/watch/123")


def test_password_hashing_and_verification() -> None:
    hashed = hash_password("MyStrongPass!")
    assert verify_password("MyStrongPass!", hashed) is True
    assert verify_password("WrongPass", hashed) is False


def test_api_auth_crud_categories_and_recommendations(isolated_workspace: Path) -> None:
    client = TestClient(app)

    # Health check & public read endpoints
    health = client.get("/api/health")
    assert health.status_code == 200
    assert health.json()["status"] == "ok"

    list_resp = client.get("/api/videos")
    assert list_resp.status_code == 200
    assert len(list_resp.json()["videos"]) == 2

    # Unauthenticated write must be rejected
    unauth = client.post(
        "/api/videos",
        json={"url": "https://vimeo.com/999999", "title": "Unauthorized", "category": "tech"},
    )
    assert unauth.status_code == 401

    # Login fails with wrong password, succeeds with valid credentials
    bad_login = client.post("/api/auth/login", json={"username": "admin", "password": "wrong"})
    assert bad_login.status_code == 401

    login = client.post("/api/auth/login", json={"username": "admin", "password": "SecretPass123!"})
    assert login.status_code == 200
    token = login.json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}

    me = client.get("/api/auth/me", headers=headers)
    assert me.status_code == 200
    assert me.json()["username"] == "admin"

    # Add a new Vimeo video
    with patch("app.video_service.fetch_oembed_metadata", AsyncMock(return_value=("Vimeo Test", ""))):
        create_resp = client.post(
            "/api/videos",
            headers=headers,
            json={
                "url": "https://vimeo.com/1084537",
                "title": "Big Buck Bunny Vimeo",
                "description": "Open movie demo",
                "category": "tech",
                "tags": ["animation", "vimeo"],
            },
        )
    assert create_resp.status_code == 201
    created = create_resp.json()["video"]
    assert created["platform"] == "vimeo"
    assert created["source_id"] == "1084537"

    # Duplicate URL/source must return 409 Conflict
    dup_resp = client.post(
        "/api/videos",
        headers=headers,
        json={"url": "https://player.vimeo.com/video/1084537", "title": "Duplicate", "category": "tech"},
    )
    assert dup_resp.status_code == 409

    # Update video
    upd_resp = client.put(
        f"/api/videos/{created['id']}",
        headers=headers,
        json={"title": "Big Buck Bunny Vimeo Updated", "tags": ["animation", "python"]},
    )
    assert upd_resp.status_code == 200
    assert upd_resp.json()["video"]["title"] == "Big Buck Bunny Vimeo Updated"

    # Recommendations (Score = 5C + 3T + 2H + R)
    rec_resp = client.get("/api/recommendations/vid_seed_1?history=vid_seed_1")
    assert rec_resp.status_code == 200
    recs = rec_resp.json()["recommendations"]
    assert all(item["video"]["id"] != "vid_seed_1" for item in recs)
    assert recs[0]["video"]["id"] == "vid_seed_2"  # Matches both category (C=1) and tags (T=2)

    # Category management
    add_cat = client.post("/api/categories", headers=headers, json={"name": "Science"})
    assert add_cat.status_code == 201
    assert add_cat.json()["category"]["id"] == "science"

    del_sys_cat = client.delete("/api/categories/all", headers=headers)
    assert del_sys_cat.status_code == 400

    del_cat = client.delete("/api/categories/science", headers=headers)
    assert del_cat.status_code == 200

    # Delete video
    del_vid = client.delete(f"/api/videos/{created['id']}", headers=headers)
    assert del_vid.status_code == 200
    assert client.get(f"/api/videos/{created['id']}").status_code == 404


@pytest.mark.asyncio
async def test_github_repo_atomic_retry_and_rate_limit(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("GITHUB_TOKEN", "ghp_test_token_123")
    monkeypatch.setenv("GITHUB_OWNER", "testowner")
    monkeypatch.setenv("GITHUB_REPO", "MyTube")
    monkeypatch.setenv("GITHUB_BRANCH", "main")

    storage = RepoStorage()
    initial_payload = {"version": 1, "videos": []}
    b64_content = base64.b64encode(json.dumps(initial_payload).encode("utf-8")).decode("ascii")

    get_response = httpx.Response(200, json={"content": b64_content, "sha": "sha_1"})
    conflict_put = httpx.Response(409, json={"message": "sha mismatch"})
    get_response_2 = httpx.Response(200, json={"content": b64_content, "sha": "sha_2"})
    ok_put = httpx.Response(200, json={"commit": {"sha": "commit_abc1234"}})

    mock_client = AsyncMock()
    mock_client.get.side_effect = [get_response, get_response_2]
    mock_client.put.side_effect = [conflict_put, ok_put]
    mock_client.__aenter__.return_value = mock_client

    with patch("app.github_repo.httpx.AsyncClient", return_value=mock_client):
        result, sha, msg = await storage.update_json_atomic(
            "data/videos.json",
            lambda d: ({**d, "videos": [{"id": "v1"}]}, "v1"),
            "test commit",
        )
    assert result == "v1"
    assert sha == "commit_abc1234"
    assert "commit_" in msg

    # Rate-limit handling
    rate_limited = httpx.Response(429, headers={"Retry-After": "60"}, json={"message": "rate limit"})
    mock_rl_client = AsyncMock()
    mock_rl_client.get.return_value = rate_limited
    mock_rl_client.__aenter__.return_value = mock_rl_client

    with patch("app.github_repo.httpx.AsyncClient", return_value=mock_rl_client):
        with pytest.raises(GitHubRateLimitError):
            await storage.read_json("data/videos.json")


@pytest.mark.asyncio
async def test_telegram_bot_commands_and_authorization(isolated_workspace: Path) -> None:
    storage = RepoStorage(project_root=isolated_workspace)
    service = VideoService(storage=storage)

    def make_update(user_id: int, text: str = "") -> MagicMock:
        update = MagicMock()
        update.effective_user = SimpleNamespace(id=user_id)
        update.message = MagicMock()
        update.message.text = text
        update.message.reply_text = AsyncMock()
        return update

    ctx = MagicMock()
    ctx.bot_data = {"video_service": service}
    ctx.user_data = {}
    ctx.args = []

    # Unauthorized user blocked from /list
    unauth_update = make_update(999999)
    await bot.list_command(unauth_update, ctx)
    unauth_update.message.reply_text.assert_awaited_once()
    assert "Access denied" in unauth_update.message.reply_text.call_args.args[0]

    # Authorized user /list, /search, /categories, /delete
    auth_update = make_update(111222333)
    await bot.list_command(auth_update, ctx)
    assert "Python FastAPI Tutorial" in auth_update.message.reply_text.call_args.args[0]

    ctx.args = ["Advanced"]
    search_update = make_update(111222333)
    await bot.search_command(search_update, ctx)
    assert "Advanced FastAPI Patterns" in search_update.message.reply_text.call_args.args[0]

    ctx.args = []
    cat_update = make_update(111222333)
    await bot.categories_command(cat_update, ctx)
    assert "Tutorials" in cat_update.message.reply_text.call_args.args[0]

    ctx.args = ["vid_seed_2"]
    del_update = make_update(111222333)
    await bot.delete_command(del_update, ctx)
    assert "Deleted video 'vid_seed_2'" in del_update.message.reply_text.call_args.args[0]


def test_private_library_requires_auth_for_reads(
    isolated_workspace: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("PRIVATE_LIBRARY", "true")
    client = TestClient(app)

    health = client.get("/api/health")
    assert health.status_code == 200
    assert health.json()["private_library"] is True

    # All library read endpoints must reject unauthenticated callers
    for path in (
        "/api/videos",
        "/api/videos/vid_seed_1",
        "/api/categories",
        "/api/recommendations/vid_seed_1",
    ):
        resp = client.get(path)
        assert resp.status_code == 401, f"Expected 401 for {path}, got {resp.status_code}"

    # Login and verify reads succeed with Bearer token
    login = client.post("/api/auth/login", json={"username": "admin", "password": "SecretPass123!"})
    assert login.status_code == 200
    headers = {"Authorization": f"Bearer {login.json()['access_token']}"}

    assert client.get("/api/videos", headers=headers).status_code == 200
    assert client.get("/api/videos/vid_seed_1", headers=headers).status_code == 200
    assert client.get("/api/categories", headers=headers).status_code == 200
    assert client.get("/api/recommendations/vid_seed_1", headers=headers).status_code == 200
