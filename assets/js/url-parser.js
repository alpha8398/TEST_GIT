/**
 * MyTube URL Parser & Video Source Detector
 * Detects YouTube, Google Drive, Vimeo, and Direct MP4/WebM/Ogg URLs.
 * Does not attempt to bypass embedding or access restrictions.
 */
window.MyTubeUrlParser = (function () {
  const YOUTUBE_ID_RE = /^[A-Za-z0-9_-]{11}$/;
  const VIMEO_ID_RE = /^\d{4,12}$/;
  const GDRIVE_ID_RE = /^[A-Za-z0-9_-]{15,64}$/;
  const DIRECT_VIDEO_EXT_RE = /\.(mp4|webm|ogg)(\?.*)?$/i;

  function parseVideoUrl(rawUrl) {
    const trimmed = (rawUrl || "").trim();
    if (!trimmed) {
      return { valid: false, platform: "unsupported", sourceId: "", reason: "Empty URL" };
    }

    let url;
    try {
      url = new URL(trimmed);
    } catch {
      return { valid: false, platform: "unsupported", sourceId: "", reason: "Invalid URL format" };
    }

    if (url.protocol !== "http:" && url.protocol !== "https:") {
      return { valid: false, platform: "unsupported", sourceId: "", reason: "Only HTTP/HTTPS URLs are supported" };
    }

    const host = url.hostname.toLowerCase();

    // 1. YouTube
    if (host === "youtu.be" || host.endsWith(".youtu.be")) {
      const id = url.pathname.split("/").filter(Boolean)[0] || "";
      if (YOUTUBE_ID_RE.test(id)) {
        return buildResult("youtube", id, trimmed);
      }
      return { valid: false, platform: "unsupported", sourceId: "", reason: "Invalid YouTube short link ID" };
    }

    if (host === "youtube.com" || host === "www.youtube.com" || host === "m.youtube.com" || host === "youtube-nocookie.com") {
      let id = url.searchParams.get("v") || "";
      if (!id) {
        const parts = url.pathname.split("/").filter(Boolean);
        if (parts.length >= 2 && ["embed", "shorts", "live", "v"].includes(parts[0])) {
          id = parts[1];
        }
      }
      if (YOUTUBE_ID_RE.test(id)) {
        return buildResult("youtube", id, trimmed);
      }
      return { valid: false, platform: "unsupported", sourceId: "", reason: "Could not extract valid 11-character YouTube video ID" };
    }

    // 2. Google Drive
    if (host === "drive.google.com" || host === "docs.google.com") {
      let id = url.searchParams.get("id") || "";
      if (!id) {
        const match = url.pathname.match(/\/file\/d\/([A-Za-z0-9_-]+)/);
        if (match) id = match[1];
      }
      if (GDRIVE_ID_RE.test(id)) {
        return buildResult("gdrive", id, trimmed);
      }
      return { valid: false, platform: "unsupported", sourceId: "", reason: "Could not extract Google Drive file ID" };
    }

    // 3. Vimeo
    if (host === "vimeo.com" || host === "www.vimeo.com" || host === "player.vimeo.com") {
      const parts = url.pathname.split("/").filter(Boolean);
      const numericPart = parts.find((p) => VIMEO_ID_RE.test(p)) || "";
      if (numericPart) {
        return buildResult("vimeo", numericPart, trimmed);
      }
      return { valid: false, platform: "unsupported", sourceId: "", reason: "Could not extract Vimeo video ID" };
    }

    // 4. Direct HTML5 Video (MP4 / WebM / Ogg)
    if (DIRECT_VIDEO_EXT_RE.test(url.pathname)) {
      const fileName = url.pathname.split("/").filter(Boolean).pop() || "video.mp4";
      return buildResult("mp4", fileName, trimmed);
    }

    return {
      valid: false,
      platform: "unsupported",
      sourceId: "",
      reason: "Unsupported video source. Supported: YouTube, Google Drive, Vimeo, and direct MP4/WebM/Ogg links.",
    };
  }

  function buildResult(platform, sourceId, originalUrl) {
    let embedUrl = originalUrl;
    let defaultThumbnail = "";

    if (platform === "youtube") {
      embedUrl = `https://www.youtube.com/embed/${sourceId}?enablejsapi=1&rel=0`;
      defaultThumbnail = `https://i.ytimg.com/vi/${sourceId}/hqdefault.jpg`;
    } else if (platform === "gdrive") {
      embedUrl = `https://drive.google.com/file/d/${sourceId}/preview`;
    } else if (platform === "vimeo") {
      embedUrl = `https://player.vimeo.com/video/${sourceId}`;
    }

    return {
      valid: true,
      platform,
      sourceId,
      embedUrl,
      defaultThumbnail,
      normalizedKey: platform === "mp4" ? originalUrl : `${platform}:${sourceId}`,
    };
  }

  function getThumbnailUrl(video) {
    if (video.thumbnail && video.thumbnail.trim()) {
      return video.thumbnail.trim();
    }
    if (video.platform === "youtube" && video.source_id) {
      return `https://i.ytimg.com/vi/${video.source_id}/hqdefault.jpg`;
    }
    return "";
  }

  return {
    parseVideoUrl,
    getThumbnailUrl,
  };
})();
