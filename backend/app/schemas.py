"""Pydantic schemas for MyTube REST API."""

from typing import Literal, Optional
from pydantic import BaseModel, Field, field_validator


PlatformType = Literal["youtube", "gdrive", "vimeo", "mp4"]


class LoginRequest(BaseModel):
    username: str = Field(..., min_length=1, max_length=64)
    password: str = Field(..., min_length=1, max_length=256)


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    username: str
    expires_in_minutes: int


class AdminUserResponse(BaseModel):
    username: str


class VideoInspectRequest(BaseModel):
    url: str = Field(..., min_length=5, max_length=1000)


class VideoInspectResponse(BaseModel):
    url: str
    platform: PlatformType
    source_id: str
    title: str
    thumbnail: str
    duplicate: bool = False
    duplicate_id: Optional[str] = None
    duplicate_title: Optional[str] = None


class VideoBase(BaseModel):
    url: str = Field(..., min_length=5, max_length=1000)
    title: str = Field(..., min_length=1, max_length=200)
    description: str = Field(default="", max_length=2000)
    thumbnail: str = Field(default="", max_length=1000)
    category: str = Field(default="tutorials", min_length=1, max_length=64)
    tags: list[str] = Field(default_factory=list, max_length=25)
    duration: str = Field(default="", max_length=32)

    @field_validator("title", "url", "description", "thumbnail", "duration", mode="before")
    @classmethod
    def strip_strings(cls, value: object) -> str:
        if value is None:
            return ""
        return str(value).strip()

    @field_validator("category", mode="before")
    @classmethod
    def normalize_category(cls, value: object) -> str:
        cleaned = str(value or "tutorials").strip().lower()
        return cleaned or "tutorials"

    @field_validator("tags", mode="before")
    @classmethod
    def normalize_tags(cls, value: object) -> list[str]:
        if value is None:
            return []
        if isinstance(value, str):
            items = value.split(",")
        else:
            items = list(value)
        seen: set[str] = set()
        result: list[str] = []
        for item in items:
            tag = str(item).strip().lower()
            if tag and tag not in seen:
                seen.add(tag)
                result.append(tag[:40])
        return result


class VideoCreate(VideoBase):
    pass


class VideoUpdate(BaseModel):
    url: Optional[str] = Field(default=None, min_length=5, max_length=1000)
    title: Optional[str] = Field(default=None, min_length=1, max_length=200)
    description: Optional[str] = Field(default=None, max_length=2000)
    thumbnail: Optional[str] = Field(default=None, max_length=1000)
    category: Optional[str] = Field(default=None, min_length=1, max_length=64)
    tags: Optional[list[str]] = Field(default=None, max_length=25)
    duration: Optional[str] = Field(default=None, max_length=32)

    @field_validator("tags", mode="before")
    @classmethod
    def normalize_optional_tags(cls, value: object) -> Optional[list[str]]:
        if value is None:
            return None
        return VideoBase.normalize_tags(value)


class VideoRecord(BaseModel):
    id: str
    title: str
    description: str = ""
    url: str
    platform: PlatformType
    source_id: str
    thumbnail: str = ""
    category: str
    tags: list[str] = Field(default_factory=list)
    duration: str = ""
    created_at: str
    updated_at: str


class VideoListResponse(BaseModel):
    version: int = 1
    updated_at: str
    videos: list[VideoRecord]


class VideoMutationResponse(BaseModel):
    video: VideoRecord
    sync_message: str
    commit_sha: Optional[str] = None


class DeleteResponse(BaseModel):
    deleted_id: str
    sync_message: str
    commit_sha: Optional[str] = None


class CategoryCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=40)

    @field_validator("name", mode="before")
    @classmethod
    def strip_name(cls, value: object) -> str:
        return str(value or "").strip()


class CategoryRecord(BaseModel):
    id: str
    name: str
    slug: str
    is_system: bool = False


class CategoryListResponse(BaseModel):
    version: int = 1
    updated_at: str
    categories: list[CategoryRecord]


class CategoryMutationResponse(BaseModel):
    category: CategoryRecord
    sync_message: str
    commit_sha: Optional[str] = None


class RecommendationItem(BaseModel):
    video: VideoRecord
    score: float
    breakdown: dict[str, float]


class RecommendationResponse(BaseModel):
    video_id: str
    recommendations: list[RecommendationItem]
