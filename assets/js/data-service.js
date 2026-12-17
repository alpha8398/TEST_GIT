/**
 * MyTube Data Service
 * Loads video & category metadata from the backend API (if configured and reachable)
 * with seamless fallback to static GitHub Pages JSON files in /data/.
 */
window.MyTubeData = (function () {
  let cachedVideos = null;
  let cachedCategories = null;

  async function fetchJson(url) {
    const resp = await fetch(url, { cache: "no-store" });
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status} loading ${url}`);
    }
    return resp.json();
  }

  async function loadVideos(forceRefresh = false) {
    if (cachedVideos && !forceRefresh) return cachedVideos;
    const apiBase = window.MyTubeConfig.getApiBaseUrl();

    if (apiBase) {
      try {
        const data = await fetchJson(`${apiBase}/api/videos`);
        if (Array.isArray(data.videos)) {
          cachedVideos = data.videos;
          return cachedVideos;
        }
      } catch {
        // Fallback to static data/videos.json when backend is offline or GitHub Pages static mode
      }
    }

    const staticData = await fetchJson(window.MyTubeConfig.STATIC_VIDEOS_PATH);
    cachedVideos = Array.isArray(staticData.videos) ? staticData.videos : [];
    return cachedVideos;
  }

  async function loadCategories(forceRefresh = false) {
    if (cachedCategories && !forceRefresh) return cachedCategories;
    const apiBase = window.MyTubeConfig.getApiBaseUrl();

    if (apiBase) {
      try {
        const data = await fetchJson(`${apiBase}/api/categories`);
        if (Array.isArray(data.categories)) {
          cachedCategories = data.categories;
          return cachedCategories;
        }
      } catch {
        // Fallback to static data/categories.json
      }
    }

    const staticData = await fetchJson(window.MyTubeConfig.STATIC_CATEGORIES_PATH);
    cachedCategories = Array.isArray(staticData.categories) ? staticData.categories : [];
    return cachedCategories;
  }

  function filterVideos(videos, { query = "", category = "all" } = {}) {
    const q = query.trim().toLowerCase();
    const cat = (category || "all").toLowerCase();

    return videos.filter((video) => {
      const catMatches = cat === "all" || (video.category || "").toLowerCase() === cat;
      if (!catMatches) return false;
      if (!q) return true;

      const haystack = [
        video.title || "",
        video.description || "",
        video.category || "",
        ...(video.tags || []),
      ]
        .join(" ")
        .toLowerCase();

      return haystack.includes(q);
    });
  }

  function sortRecentlyAdded(videos) {
    return [...videos].sort((a, b) => {
      const ta = Date.parse(a.created_at || 0) || 0;
      const tb = Date.parse(b.created_at || 0) || 0;
      return tb - ta;
    });
  }

  function formatDate(isoString) {
    if (!isoString) return "";
    const date = new Date(isoString);
    if (Number.isNaN(date.getTime())) return "";
    return date.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
  }

  return {
    loadVideos,
    loadCategories,
    filterVideos,
    sortRecentlyAdded,
    formatDate,
  };
})();
