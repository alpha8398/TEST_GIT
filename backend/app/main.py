"""FastAPI REST API entrypoint for MyTube."""

import os
from typing import Optional

from fastapi import Depends, FastAPI, HTTPException, Query, Request, status
from fastapi.middleware.cors import CORSMiddleware
from slowapi import Limiter, _rate_limit_exceeded_handler
from slowapi.errors import RateLimitExceeded
from slowapi.util import get_remote_address

from .auth import authenticate_admin, create_access_token, get_current_admin, is_private_library, require_read_access
from .github_repo import GitHubConflictError, GitHubRateLimitError, RepoSyncError
from .schemas import (
    AdminUserResponse,
    CategoryCreate,
    CategoryListResponse,
    CategoryMutationResponse,
    DeleteResponse,
    LoginRequest,
    RecommendationResponse,
    TokenResponse,
    VideoCreate,
    VideoInspectRequest,
    VideoInspectResponse,
    VideoListResponse,
    VideoMutationResponse,
    VideoRecord,
    VideoUpdate,
)
from .video_service import DuplicateVideoError, NotFoundError, VideoService, VideoValidationError

limiter = Limiter(key_func=get_remote_address)

app = FastAPI(
    title="MyTube Backend API",
    version="1.0.0",
    description="REST API for MyTube personal video library, recommendations, and GitHub JSON sync.",
)
app.state.limiter = limiter
app.add_exception_handler(RateLimitExceeded, _rate_limit_exceeded_handler)


def _get_cors_origins() -> list[str]:
    raw = os.getenv("CORS_ORIGINS", "http://localhost:5500,http://127.0.0.1:5500")
    origins = [origin.strip() for origin in raw.split(",") if origin.strip()]
    return origins or ["http://localhost:5500"]


app.add_middleware(
    CORSMiddleware,
    allow_origins=_get_cors_origins(),
    allow_credentials=False,
    allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)


def get_video_service() -> VideoService:
    return VideoService()


def _map_service_error(exc: Exception) -> HTTPException:
    if isinstance(exc, NotFoundError):
        return HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc))
    if isinstance(exc, DuplicateVideoError):
        return HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc))
    if isinstance(exc, VideoValidationError):
        return HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))
    if isinstance(exc, GitHubRateLimitError):
        return HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail=str(exc))
    if isinstance(exc, GitHubConflictError):
        return HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc))
    if isinstance(exc, RepoSyncError):
        return HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc))
    return HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=str(exc))


@app.get("/api/health")
async def health_check(service: VideoService = Depends(get_video_service)) -> dict[str, object]:
    return {
        "status": "ok",
        "github_sync_enabled": service.storage.is_github_configured(),
        "private_library": is_private_library(),
    }


@app.post("/api/auth/login", response_model=TokenResponse)
@limiter.limit("10/minute")
async def login(request: Request, payload: LoginRequest) -> TokenResponse:
    if not authenticate_admin(payload.username, payload.password):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid username or password.",
        )
    token, expire_minutes = create_access_token(payload.username)
    return TokenResponse(
        access_token=token,
        username=payload.username,
        expires_in_minutes=expire_minutes,
    )


@app.get("/api/auth/me", response_model=AdminUserResponse)
async def auth_me(admin_user: str = Depends(get_current_admin)) -> AdminUserResponse:
    return AdminUserResponse(username=admin_user)


@app.get("/api/videos", response_model=VideoListResponse)
async def get_videos(
    q: str = Query(default="", max_length=200),
    category: str = Query(default="all", max_length=64),
    _reader: str | None = Depends(require_read_access),
    service: VideoService = Depends(get_video_service),
) -> VideoListResponse:
    try:
        data = await service.list_videos(q=q, category=category)
        return VideoListResponse(**data)
    except Exception as exc:
        raise _map_service_error(exc) from exc


@app.get("/api/videos/{video_id}", response_model=VideoRecord)
async def get_video(
    video_id: str,
    _reader: str | None = Depends(require_read_access),
    service: VideoService = Depends(get_video_service),
) -> VideoRecord:
    try:
        return await service.get_video(video_id)
    except Exception as exc:
        raise _map_service_error(exc) from exc


@app.post("/api/videos/inspect", response_model=VideoInspectResponse)
@limiter.limit("30/minute")
async def inspect_video_url(
    request: Request,
    payload: VideoInspectRequest,
    _admin: str = Depends(get_current_admin),
    service: VideoService = Depends(get_video_service),
) -> VideoInspectResponse:
    try:
        return await service.inspect_url(payload.url)
    except Exception as exc:
        raise _map_service_error(exc) from exc


@app.post("/api/videos", response_model=VideoMutationResponse, status_code=status.HTTP_201_CREATED)
@limiter.limit("20/minute")
async def create_video(
    request: Request,
    payload: VideoCreate,
    _admin: str = Depends(get_current_admin),
    service: VideoService = Depends(get_video_service),
) -> VideoMutationResponse:
    try:
        record, commit_sha, sync_msg = await service.add_video(payload)
        return VideoMutationResponse(video=record, commit_sha=commit_sha, sync_message=sync_msg)
    except Exception as exc:
        raise _map_service_error(exc) from exc


@app.put("/api/videos/{video_id}", response_model=VideoMutationResponse)
@limiter.limit("20/minute")
async def update_video(
    request: Request,
    video_id: str,
    payload: VideoUpdate,
    _admin: str = Depends(get_current_admin),
    service: VideoService = Depends(get_video_service),
) -> VideoMutationResponse:
    try:
        record, commit_sha, sync_msg = await service.update_video(video_id, payload)
        return VideoMutationResponse(video=record, commit_sha=commit_sha, sync_message=sync_msg)
    except Exception as exc:
        raise _map_service_error(exc) from exc


@app.delete("/api/videos/{video_id}", response_model=DeleteResponse)
@limiter.limit("20/minute")
async def delete_video(
    request: Request,
    video_id: str,
    _admin: str = Depends(get_current_admin),
    service: VideoService = Depends(get_video_service),
) -> DeleteResponse:
    try:
        deleted_id, commit_sha, sync_msg = await service.delete_video(video_id)
        return DeleteResponse(deleted_id=deleted_id, commit_sha=commit_sha, sync_message=sync_msg)
    except Exception as exc:
        raise _map_service_error(exc) from exc


@app.get("/api/categories", response_model=CategoryListResponse)
async def get_categories(
    _reader: str | None = Depends(require_read_access),
    service: VideoService = Depends(get_video_service),
) -> CategoryListResponse:
    try:
        data = await service.list_categories()
        return CategoryListResponse(**data)
    except Exception as exc:
        raise _map_service_error(exc) from exc


@app.post("/api/categories", response_model=CategoryMutationResponse, status_code=status.HTTP_201_CREATED)
@limiter.limit("20/minute")
async def create_category(
    request: Request,
    payload: CategoryCreate,
    _admin: str = Depends(get_current_admin),
    service: VideoService = Depends(get_video_service),
) -> CategoryMutationResponse:
    try:
        record, commit_sha, sync_msg = await service.add_category(payload)
        return CategoryMutationResponse(category=record, commit_sha=commit_sha, sync_message=sync_msg)
    except Exception as exc:
        raise _map_service_error(exc) from exc


@app.delete("/api/categories/{category_id}", response_model=DeleteResponse)
@limiter.limit("20/minute")
async def delete_category(
    request: Request,
    category_id: str,
    _admin: str = Depends(get_current_admin),
    service: VideoService = Depends(get_video_service),
) -> DeleteResponse:
    try:
        deleted_id, commit_sha, sync_msg = await service.delete_category(category_id)
        return DeleteResponse(deleted_id=deleted_id, commit_sha=commit_sha, sync_message=sync_msg)
    except Exception as exc:
        raise _map_service_error(exc) from exc


@app.get("/api/recommendations/{video_id}", response_model=RecommendationResponse)
async def get_recommendations(
    video_id: str,
    history: Optional[str] = Query(default=None, description="Comma-separated watched video IDs"),
    limit: int = Query(default=8, ge=1, le=30),
    _reader: str | None = Depends(require_read_access),
    service: VideoService = Depends(get_video_service),
) -> RecommendationResponse:
    try:
        history_ids = [item.strip() for item in history.split(",") if item.strip()] if history else []
        items = await service.get_recommendations(video_id=video_id, history_ids=history_ids, limit=limit)
        return RecommendationResponse(video_id=video_id, recommendations=items)
    except Exception as exc:
        raise _map_service_error(exc) from exc
