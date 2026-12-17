"""Core video validation, metadata extraction, CRUD, and recommendation service."""

import ipaddress
import os
import re
import uuid
from datetime import datetime, timezone
from typing import Any
from urllib.parse import parse_qs, urlparse

import httpx

from .github_repo import RepoStorage
from .schemas import (
    CategoryCreate,
    CategoryRecord,
    PlatformType,
    RecommendationItem,
    VideoCreate,
    VideoInspectResponse,
    VideoRecord,
    VideoUpdate,
)

YOUTUBE_ID_RE = re.compile(r"^[A-Za-z0-9_-]{11}$")
VIMEO_ID_RE = re.compile(r"^\d{4,12}$")
GDRIVE_ID_RE = re.compile(r"^[A-Za-z0-9_-]{15,64}$")
DIRECT_VIDEO_EXT_RE = re.compile(r"\.(mp4|webm|ogg)$", re.IGNORECASE)
SLUG_RE = re.compile(r"[^a-z0-9]+")


class VideoValidationError(ValueError):
    """Raised when a URL or video payload fails validation."""


class DuplicateVideoError(ValueError):
    """Raised when a video already exists in the library."""


class NotFoundError(LookupError):
    """Raised when a requested video or category does not exist."""


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _validate_public_http_url(raw_url: str) -> urlparse:
    trimmed = raw_url.strip()
    parsed = urlparse(trimmed)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        raise VideoValidationError("URL must be a valid HTTP or HTTPS address.")

    hostname = (parsed.hostname or "").lower()
    if hostname in ("localhost", "127.0.0.1", "::1") or hostname.endswith(".local"):
        raise VideoValidationError("Local or private network URLs are not allowed.")

    try:
        ip_obj = ipaddress.ip_address(hostname)
        if ip_obj.is_private or ip_obj.is_loopback or ip_obj.is_link_local or ip_obj.is_reserved:
            raise VideoValidationError("Private or reserved IP URLs are not allowed.")
    except ValueError:
        pass  # Hostname is a domain name, not a literal IP

    return parsed


def detect_video_source(raw_url: str) -> tuple[PlatformType, str, str]:
    """Return (platform, source_id, default_thumbnail) or raise VideoValidationError."""
    parsed = _validate_public_http_url(raw_url)
    host = (parsed.hostname or "").lower()
    path_parts = [p for p in parsed.path.split("/") if p]

    # 1. YouTube
    if host == "youtu.be" or host.endswith(".youtu.be"):
        vid_id = path_parts[0] if path_parts else ""
        if YOUTUBE_ID_RE.match(vid_id):
            return "youtube", vid_id, f"https://i.ytimg.com/vi/{vid_id}/hqdefault.jpg"
        raise VideoValidationError("Invalid YouTube short link video ID.")

    if host in ("youtube.com", "www.youtube.com", "m.youtube.com", "youtube-nocookie.com"):
        qs = parse_qs(parsed.query)
        vid_id = (qs.get("v") or [""])[0]
        if not vid_id and len(path_parts) >= 2 and path_parts[0] in ("embed", "shorts", "live", "v"):
            vid_id = path_parts[1]
        if YOUTUBE_ID_RE.match(vid_id):
            return "youtube", vid_id, f"https://i.ytimg.com/vi/{vid_id}/hqdefault.jpg"
        raise VideoValidationError("Could not extract a valid 11-character YouTube video ID.")

    # 2. Google Drive
    if host in ("drive.google.com", "docs.google.com"):
        qs = parse_qs(parsed.query)
        file_id = (qs.get("id") or [""])[0]
        if not file_id:
            match = re.search(r"/file/d/([A-Za-z0-9_-]+)", parsed.path)
            if match:
                file_id = match.group(1)
        if GDRIVE_ID_RE.match(file_id):
            return "gdrive", file_id, ""
        raise VideoValidationError("Could not extract a valid Google Drive file ID.")

    # 3. Vimeo
    if host in ("vimeo.com", "www.vimeo.com", "player.vimeo.com"):
        vid_id = next((part for part in path_parts if VIMEO_ID_RE.match(part)), "")
        if vid_id:
            return "vimeo", vid_id, ""
        raise VideoValidationError("Could not extract a valid Vimeo video ID.")

    # 4. Direct MP4 / WebM / Ogg
    if DIRECT_VIDEO_EXT_RE.search(parsed.path):
        file_name = path_parts[-1] if path_parts else "video.mp4"
        return "mp4", file_name, ""

    raise VideoValidationError(
        "Unsupported video source. Supported platforms: YouTube, Google Drive, Vimeo, and direct MP4/WebM/Ogg URLs."
    )


def find_duplicate_video(
    videos: list[dict[str, Any]],
    url: str,
    platform: PlatformType,
    source_id: str,
    exclude_id: str | None = None,
) -> dict[str, Any] | None:
    normalized_url = url.strip().rstrip("/")
    for video in videos:
        if exclude_id and video.get("id") == exclude_id:
            continue
        existing_url = str(video.get("url", "")).strip().rstrip("/")
        if existing_url == normalized_url:
            return video
        if platform != "mp4" and video.get("platform") == platform and video.get("source_id") == source_id:
            return video
    return None


async def fetch_oembed_metadata(url: str, platform: PlatformType, source_id: str, default_thumb: str) -> tuple[str, str]:
    """Fetch title and thumbnail from public oEmbed endpoints when supported."""
    title = ""
    thumbnail = default_thumb

    oembed_url = None
    if platform == "youtube":
        oembed_url = f"https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v={source_id}&format=json"
    elif platform == "vimeo":
        oembed_url = f"https://vimeo.com/api/oembed.json?url=https://vimeo.com/{source_id}"

    if oembed_url:
        try:
            async with httpx.AsyncClient(timeout=5.0) as client:
                resp = await client.get(oembed_url)
                if resp.status_code == 200:
                    data = resp.json()
                    title = str(data.get("title") or "").strip()
                    if data.get("thumbnail_url"):
                        thumbnail = str(data["thumbnail_url"]).strip()
        except httpx.HTTPError:
            pass

    if not title and platform == "mp4":
        title = source_id.rsplit(".", 1)[0].replace("_", " ").replace("-", " ").strip()

    return title, thumbnail


class VideoService:
    """Shared business logic for FastAPI routes and the Telegram Bot."""

    def __init__(self, storage: RepoStorage | None = None) -> None:
        self.storage = storage or RepoStorage()

    @property
    def videos_path(self) -> str:
        return os.getenv("GITHUB_VIDEOS_PATH", "data/videos.json")

    @property
    def categories_path(self) -> str:
        return os.getenv("GITHUB_CATEGORIES_PATH", "data/categories.json")

    async def list_videos(self, q: str = "", category: str = "all") -> dict[str, Any]:
        data, _ = await self.storage.read_json(self.videos_path)
        videos = list(data.get("videos", []))
        cat_filter = category.strip().lower()
        query = q.strip().lower()

        if cat_filter and cat_filter != "all":
            videos = [v for v in videos if str(v.get("category", "")).lower() == cat_filter]

        if query:
            videos = [
                v
                for v in videos
                if query
                in " ".join(
                    [
                        str(v.get("title", "")),
                        str(v.get("description", "")),
                        str(v.get("category", "")),
                        " ".join(v.get("tags", [])),
                    ]
                ).lower()
            ]

        return {
            "version": data.get("version", 1),
            "updated_at": data.get("updated_at", utc_now_iso()),
            "videos": videos,
        }

    async def get_video(self, video_id: str) -> VideoRecord:
        data, _ = await self.storage.read_json(self.videos_path)
        for item in data.get("videos", []):
            if item.get("id") == video_id:
                return VideoRecord(**item)
        raise NotFoundError(f"Video '{video_id}' not found.")

    async def inspect_url(self, raw_url: str) -> VideoInspectResponse:
        platform, source_id, default_thumb = detect_video_source(raw_url)
        data, _ = await self.storage.read_json(self.videos_path)
        duplicate = find_duplicate_video(data.get("videos", []), raw_url, platform, source_id)
        title, thumbnail = await fetch_oembed_metadata(raw_url, platform, source_id, default_thumb)

        return VideoInspectResponse(
            url=raw_url.strip(),
            platform=platform,
            source_id=source_id,
            title=title,
            thumbnail=thumbnail,
            duplicate=duplicate is not None,
            duplicate_id=duplicate.get("id") if duplicate else None,
            duplicate_title=duplicate.get("title") if duplicate else None,
        )

    async def add_video(self, payload: VideoCreate) -> tuple[VideoRecord, str | None, str]:
        platform, source_id, default_thumb = detect_video_source(payload.url)
        thumbnail = payload.thumbnail or default_thumb
        if not thumbnail and platform in ("youtube", "vimeo"):
            _, fetched_thumb = await fetch_oembed_metadata(payload.url, platform, source_id, default_thumb)
            thumbnail = fetched_thumb

        def mutator(current: dict[str, Any]) -> tuple[dict[str, Any], VideoRecord]:
            videos = list(current.get("videos", []))
            duplicate = find_duplicate_video(videos, payload.url, platform, source_id)
            if duplicate:
                raise DuplicateVideoError(
                    f"Duplicate video detected: '{duplicate.get('title')}' (ID: {duplicate.get('id')})."
                )

            existing_ids = {v.get("id") for v in videos}
            new_id = f"vid_{uuid.uuid4().hex[:10]}"
            while new_id in existing_ids:
                new_id = f"vid_{uuid.uuid4().hex[:10]}"

            now = utc_now_iso()
            record = VideoRecord(
                id=new_id,
                title=payload.title,
                description=payload.description,
                url=payload.url,
                platform=platform,
                source_id=source_id,
                thumbnail=thumbnail,
                category=payload.category,
                tags=payload.tags,
                duration=payload.duration,
                created_at=now,
                updated_at=now,
            )
            videos.insert(0, record.model_dump())
            updated = {
                "version": current.get("version", 1),
                "updated_at": now,
                "videos": videos,
            }
            return updated, record

        return await self.storage.update_json_atomic(
            self.videos_path,
            mutator,
            commit_message=f"chore(library): add video '{payload.title[:50]}'",
        )

    async def update_video(self, video_id: str, payload: VideoUpdate) -> tuple[VideoRecord, str | None, str]:
        updates = payload.model_dump(exclude_none=True)
        new_platform_info: tuple[PlatformType, str, str] | None = None
        if "url" in updates:
            new_platform_info = detect_video_source(updates["url"])

        def mutator(current: dict[str, Any]) -> tuple[dict[str, Any], VideoRecord]:
            videos = list(current.get("videos", []))
            idx = next((i for i, v in enumerate(videos) if v.get("id") == video_id), None)
            if idx is None:
                raise NotFoundError(f"Video '{video_id}' not found.")

            target = dict(videos[idx])
            if new_platform_info is not None:
                platform, source_id, default_thumb = new_platform_info
                duplicate = find_duplicate_video(videos, updates["url"], platform, source_id, exclude_id=video_id)
                if duplicate:
                    raise DuplicateVideoError(f"Another video already uses this URL (ID: {duplicate.get('id')}).")
                target["url"] = updates["url"]
                target["platform"] = platform
                target["source_id"] = source_id
                if not updates.get("thumbnail") and not target.get("thumbnail"):
                    target["thumbnail"] = default_thumb

            for field in ("title", "description", "thumbnail", "category", "tags", "duration"):
                if field in updates:
                    target[field] = updates[field]

            now = utc_now_iso()
            target["updated_at"] = now
            record = VideoRecord(**target)
            videos[idx] = record.model_dump()
            updated = {
                "version": current.get("version", 1),
                "updated_at": now,
                "videos": videos,
            }
            return updated, record

        return await self.storage.update_json_atomic(
            self.videos_path,
            mutator,
            commit_message=f"chore(library): update video '{video_id}'",
        )

    async def delete_video(self, video_id: str) -> tuple[str, str | None, str]:
        def mutator(current: dict[str, Any]) -> tuple[dict[str, Any], str]:
            videos = list(current.get("videos", []))
            remaining = [v for v in videos if v.get("id") != video_id]
            if len(remaining) == len(videos):
                raise NotFoundError(f"Video '{video_id}' not found.")
            updated = {
                "version": current.get("version", 1),
                "updated_at": utc_now_iso(),
                "videos": remaining,
            }
            return updated, video_id

        return await self.storage.update_json_atomic(
            self.videos_path,
            mutator,
            commit_message=f"chore(library): delete video '{video_id}'",
        )

    async def list_categories(self) -> dict[str, Any]:
        data, _ = await self.storage.read_json(self.categories_path)
        return {
            "version": data.get("version", 1),
            "updated_at": data.get("updated_at", utc_now_iso()),
            "categories": data.get("categories", []),
        }

    async def add_category(self, payload: CategoryCreate) -> tuple[CategoryRecord, str | None, str]:
        slug = SLUG_RE.sub("-", payload.name.lower()).strip("-")
        if not slug:
            raise VideoValidationError("Category name must contain alphanumeric characters.")

        def mutator(current: dict[str, Any]) -> tuple[dict[str, Any], CategoryRecord]:
            categories = list(current.get("categories", []))
            if any(c.get("id") == slug or c.get("name", "").lower() == payload.name.lower() for c in categories):
                raise DuplicateVideoError(f"Category '{payload.name}' already exists.")

            record = CategoryRecord(id=slug, name=payload.name, slug=slug, is_system=False)
            categories.append(record.model_dump())
            updated = {
                "version": current.get("version", 1),
                "updated_at": utc_now_iso(),
                "categories": categories,
            }
            return updated, record

        return await self.storage.update_json_atomic(
            self.categories_path,
            mutator,
            commit_message=f"chore(categories): add '{payload.name}'",
        )

    async def delete_category(self, category_id: str) -> tuple[str, str | None, str]:
        def mutator(current: dict[str, Any]) -> tuple[dict[str, Any], str]:
            categories = list(current.get("categories", []))
            target = next((c for c in categories if c.get("id") == category_id), None)
            if not target:
                raise NotFoundError(f"Category '{category_id}' not found.")
            if target.get("is_system"):
                raise VideoValidationError("System categories cannot be deleted.")
            remaining = [c for c in categories if c.get("id") != category_id]
            updated = {
                "version": current.get("version", 1),
                "updated_at": utc_now_iso(),
                "categories": remaining,
            }
            return updated, category_id

        return await self.storage.update_json_atomic(
            self.categories_path,
            mutator,
            commit_message=f"chore(categories): delete '{category_id}'",
        )

    @staticmethod
    def _recency_score(created_at: str) -> float:
        try:
            dt = datetime.fromisoformat(created_at.replace("Z", "+00:00"))
            age_days = max(0.0, (datetime.now(timezone.utc) - dt).total_seconds() / 86400.0)
            return round(1.0 / (1.0 + age_days / 30.0), 4)
        except ValueError:
            return 0.1

    async def get_recommendations(
        self,
        video_id: str,
        history_ids: list[str] | None = None,
        limit: int = 8,
    ) -> list[RecommendationItem]:
        """Score = 5C + 3T + 2H + R recommendation engine."""
        data, _ = await self.storage.read_json(self.videos_path)
        all_videos = [VideoRecord(**v) for v in data.get("videos", [])]
        current = next((v for v in all_videos if v.id == video_id), None)
        if not current:
            raise NotFoundError(f"Video '{video_id}' not found.")

        history = history_ids or []
        by_id = {v.id: v for v in all_videos}
        cat_weights: dict[str, float] = {}
        tag_weights: dict[str, float] = {}

        for idx, hid in enumerate(history):
            hv = by_id.get(hid)
            if not hv:
                continue
            decay = max(0.25, 1.0 - idx * 0.08)
            cat_weights[hv.category] = cat_weights.get(hv.category, 0.0) + decay
            for tag in hv.tags:
                tag_weights[tag.lower()] = tag_weights.get(tag.lower(), 0.0) + decay

        max_cat = max([1.0, *cat_weights.values()])
        max_tag = max([1.0, *tag_weights.values()])
        recent_set = set(history[:2])
        current_tags = {t.lower() for t in current.tags}

        scored: list[RecommendationItem] = []
        for candidate in all_videos:
            if candidate.id == current.id:
                continue

            c_score = 1.0 if candidate.category == current.category else 0.0
            cand_tags = {t.lower() for t in candidate.tags}
            t_score = float(len(current_tags.intersection(cand_tags)))

            cat_norm = cat_weights.get(candidate.category, 0.0) / max_cat
            tag_sum = sum(tag_weights.get(t, 0.0) / max_tag for t in cand_tags)
            tag_norm = min(1.0, tag_sum / max(1, len(cand_tags)))
            h_score = cat_norm * 0.65 + tag_norm * 0.35
            if candidate.id in recent_set:
                h_score = max(0.0, h_score - 0.5)
            h_score = round(h_score, 4)

            r_score = self._recency_score(candidate.created_at)
            total = round(5.0 * c_score + 3.0 * t_score + 2.0 * h_score + r_score, 4)

            scored.append(
                RecommendationItem(
                    video=candidate,
                    score=total,
                    breakdown={"C": c_score, "T": t_score, "H": h_score, "R": r_score},
                )
            )

        scored.sort(key=lambda item: item.score, reverse=True)
        return scored[:limit]
