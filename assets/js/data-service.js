/**
 * MyTube Data & Auth Service
 * When PRIVATE_LIBRARY_MODE is enabled, enforces authenticated FastAPI reads
 * and never falls back to unauthenticated static data/videos.json.
 */
window.MyTubeData = (function () {
  let cachedVideos = null;
  let cachedCategories = null;

  function createAuthError(message = "Admin login required to access this library.") {
    const err = new Error(message);
    err.code = "AUTH_REQUIRED";
    return err;
  }

  async function fetchJson(url, token = "") {
    const headers = {};
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    const resp = await fetch(url, { cache: "no-store", headers });
    if (resp.status === 401) {
      window.MyTubeConfig.clearAuthToken();
      cachedVideos = null;
      cachedCategories = null;
      throw createAuthError("Session expired or unauthorized. Please sign in.");
    }
    if (!resp.ok) {
      const body = await resp.json().catch(() => ({}));
      throw new Error(body.detail || `HTTP ${resp.status} loading ${url}`);
    }
    return resp.json();
  }

  async function loginAdmin(username, password, apiBaseUrl = "") {
    if (apiBaseUrl) {
      window.MyTubeConfig.setApiBaseUrl(apiBaseUrl);
    }
    const base = window.MyTubeConfig.getApiBaseUrl();
    if (!base) {
      throw new Error("Enter your Backend FastAPI URL (for example http://127.0.0.1:8000).");
    }

    const resp = await fetch(`${base}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: username.trim(), password }),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      throw new Error(data.detail || `Login failed (${resp.status})`);
    }
    window.MyTubeConfig.setAuthToken(data.access_token);
    cachedVideos = null;
    cachedCategories = null;
    return data;
  }

  function logoutAdmin() {
    window.MyTubeConfig.clearAuthToken();
    cachedVideos = null;
    cachedCategories = null;
  }

  async function verifySession() {
    const base = window.MyTubeConfig.getApiBaseUrl();
    const token = window.MyTubeConfig.getAuthToken();
    if (!base || !token) return null;
    try {
      return await fetchJson(`${base}/api/auth/me`, token);
    } catch {
      return null;
    }
  }

  async function loadVideos(forceRefresh = false) {
    if (cachedVideos && !forceRefresh) return cachedVideos;
    const apiBase = window.MyTubeConfig.getApiBaseUrl();
    const token = window.MyTubeConfig.getAuthToken();

    if (window.MyTubeConfig.PRIVATE_LIBRARY_MODE) {
      if (!apiBase) throw createAuthError("Configure Backend FastAPI URL and sign in to view videos.");
      if (!token) throw createAuthError();
      const data = await fetchJson(`${apiBase}/api/videos`, token);
      cachedVideos = Array.isArray(data.videos) ? data.videos : [];
      return cachedVideos;
    }

    if (apiBase) {
      try {
        const data = await fetchJson(`${apiBase}/api/videos`, token);
        if (Array.isArray(data.videos)) {
          cachedVideos = data.videos;
          return cachedVideos;
        }
      } catch (err) {
        if (err.code === "AUTH_REQUIRED") throw err;
      }
    }

    const staticData = await fetchJson(window.MyTubeConfig.STATIC_VIDEOS_PATH);
    cachedVideos = Array.isArray(staticData.videos) ? staticData.videos : [];
    return cachedVideos;
  }

  async function loadCategories(forceRefresh = false) {
    if (cachedCategories && !forceRefresh) return cachedCategories;
    const apiBase = window.MyTubeConfig.getApiBaseUrl();
    const token = window.MyTubeConfig.getAuthToken();

    if (window.MyTubeConfig.PRIVATE_LIBRARY_MODE) {
      if (!apiBase) throw createAuthError("Configure Backend FastAPI URL and sign in.");
      if (!token) throw createAuthError();
      const data = await fetchJson(`${apiBase}/api/categories`, token);
      cachedCategories = Array.isArray(data.categories) ? data.categories : [];
      return cachedCategories;
    }

    if (apiBase) {
      try {
        const data = await fetchJson(`${apiBase}/api/categories`, token);
        if (Array.isArray(data.categories)) {
          cachedCategories = data.categories;
          return cachedCategories;
        }
      } catch (err) {
        if (err.code === "AUTH_REQUIRED") throw err;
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
    loginAdmin,
    logoutAdmin,
    verifySession,
    loadVideos,
    loadCategories,
    filterVideos,
    sortRecentlyAdded,
    formatDate,
  };
})();
