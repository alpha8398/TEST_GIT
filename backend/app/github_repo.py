"""GitHub REST API persistence layer with optimistic concurrency and local fallback."""

import asyncio
import base64
import json
import os
from pathlib import Path
from typing import Any, Callable

import httpx


PROJECT_ROOT = Path(__file__).resolve().parent.parent.parent


class RepoSyncError(Exception):
    """Base error for repository persistence failures."""


class GitHubRateLimitError(RepoSyncError):
    """Raised when GitHub API rate limits are exceeded."""


class GitHubConflictError(RepoSyncError):
    """Raised when concurrent GitHub file commits conflict after retries."""


class RepoStorage:
    """Reads and atomically updates JSON files via GitHub REST API or local workspace fallback."""

    def __init__(self, project_root: Path | None = None) -> None:
        self.project_root = project_root or PROJECT_ROOT
        self._local_lock = asyncio.Lock()

    @property
    def github_token(self) -> str:
        token = os.getenv("GITHUB_TOKEN", "").strip()
        if token.startswith("replace_with"):
            return ""
        return token

    @property
    def github_owner(self) -> str:
        return os.getenv("GITHUB_OWNER", "").strip()

    @property
    def github_repo(self) -> str:
        return os.getenv("GITHUB_REPO", "").strip()

    @property
    def github_branch(self) -> str:
        return os.getenv("GITHUB_BRANCH", "main").strip() or "main"

    def is_github_configured(self) -> bool:
        return bool(
            self.github_token
            and self.github_owner
            and self.github_repo
            and self.github_owner != "your-github-username"
        )

    def _github_url(self, repo_path: str) -> str:
        clean_path = repo_path.lstrip("/")
        return f"https://api.github.com/repos/{self.github_owner}/{self.github_repo}/contents/{clean_path}"

    def _github_headers(self) -> dict[str, str]:
        return {
            "Authorization": f"Bearer {self.github_token}",
            "Accept": "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
        }

    @staticmethod
    def _check_rate_limit(response: httpx.Response) -> None:
        if response.status_code == 429 or (
            response.status_code == 403 and response.headers.get("X-RateLimit-Remaining") == "0"
        ):
            retry_after = response.headers.get("Retry-After") or response.headers.get("X-RateLimit-Reset") or "later"
            raise GitHubRateLimitError(f"GitHub API rate limit reached. Retry after: {retry_after}.")

    async def read_json(self, repo_path: str) -> tuple[dict[str, Any], str | None]:
        """Read a JSON file from GitHub (if configured) or local disk, returning (data, sha)."""
        if not self.is_github_configured():
            local_file = self.project_root / repo_path
            if not local_file.exists():
                raise RepoSyncError(f"Local data file not found: {repo_path}")
            content = json.loads(local_file.read_text(encoding="utf-8"))
            return content, None

        async with httpx.AsyncClient(timeout=15.0) as client:
            resp = await client.get(
                self._github_url(repo_path),
                headers=self._github_headers(),
                params={"ref": self.github_branch},
            )
            self._check_rate_limit(resp)
            if resp.status_code == 404:
                raise RepoSyncError(f"File '{repo_path}' not found in GitHub repository.")
            if resp.status_code >= 400:
                raise RepoSyncError(f"GitHub read failed ({resp.status_code}): {resp.text}")

            payload = resp.json()
            raw_b64 = payload.get("content", "")
            decoded = base64.b64decode(raw_b64.encode("ascii")).decode("utf-8")
            return json.loads(decoded), payload.get("sha")

    async def write_json(
        self,
        repo_path: str,
        data: dict[str, Any],
        commit_message: str,
        sha: str | None = None,
    ) -> str | None:
        """Write JSON to GitHub (or local disk in local dev mode) and return commit SHA."""
        serialized = json.dumps(data, indent=2, ensure_ascii=False) + "\n"

        if not self.is_github_configured():
            local_file = self.project_root / repo_path
            local_file.parent.mkdir(parents=True, exist_ok=True)
            local_file.write_text(serialized, encoding="utf-8")
            return None

        encoded_b64 = base64.b64encode(serialized.encode("utf-8")).decode("ascii")
        body: dict[str, Any] = {
            "message": commit_message,
            "content": encoded_b64,
            "branch": self.github_branch,
        }
        if sha:
            body["sha"] = sha

        async with httpx.AsyncClient(timeout=15.0) as client:
            resp = await client.put(
                self._github_url(repo_path),
                headers=self._github_headers(),
                json=body,
            )
            self._check_rate_limit(resp)
            if resp.status_code in (409, 422):
                raise GitHubConflictError("Concurrent update detected on GitHub file.")
            if resp.status_code >= 400:
                raise RepoSyncError(f"GitHub commit failed ({resp.status_code}): {resp.text}")

            res_json = resp.json()
            return res_json.get("commit", {}).get("sha")

    async def update_json_atomic(
        self,
        repo_path: str,
        mutator: Callable[[dict[str, Any]], tuple[dict[str, Any], Any]],
        commit_message: str,
        max_retries: int = 3,
    ) -> tuple[Any, str | None, str]:
        """Read-modify-write with automatic retry on GitHub 409 SHA conflicts."""
        if not self.is_github_configured():
            async with self._local_lock:
                current_data, _ = await self.read_json(repo_path)
                updated_data, result = mutator(current_data)
                await self.write_json(repo_path, updated_data, commit_message, sha=None)
                return result, None, f"Saved locally to {repo_path} (GitHub token not configured)."

        last_error: Exception | None = None
        for attempt in range(max_retries):
            current_data, sha = await self.read_json(repo_path)
            updated_data, result = mutator(current_data)
            try:
                commit_sha = await self.write_json(repo_path, updated_data, commit_message, sha=sha)
                short_sha = commit_sha[:7] if commit_sha else "committed"
                return result, commit_sha, f"Committed to GitHub ({short_sha})."
            except GitHubConflictError as exc:
                last_error = exc
                await asyncio.sleep(0.25 * (attempt + 1))

        raise GitHubConflictError(
            f"Unable to commit '{repo_path}' due to concurrent updates after {max_retries} attempts."
        ) from last_error
