/**
 * MyTube Frontend Configuration
 * Supports GitHub Pages static JSON fallback and configurable FastAPI backend URL.
 */
window.MyTubeConfig = (function () {
  const API_STORAGE_KEY = "mytube_api_base_url";

  // Set your production FastAPI URL here before deploying to GitHub Pages (optional):
  const DEFAULT_PROD_API_URL = "";

  function getDefaultApiBaseUrl() {
    const host = window.location.hostname;
    if (host === "localhost" || host === "127.0.0.1") {
      return "http://127.0.0.1:8000";
    }
    return DEFAULT_PROD_API_URL;
  }

  function getApiBaseUrl() {
    const saved = localStorage.getItem(API_STORAGE_KEY);
    if (saved !== null && saved.trim() !== "") {
      return saved.trim().replace(/\/+$/, "");
    }
    return getDefaultApiBaseUrl().replace(/\/+$/, "");
  }

  function setApiBaseUrl(url) {
    const cleaned = (url || "").trim().replace(/\/+$/, "");
    if (cleaned) {
      localStorage.setItem(API_STORAGE_KEY, cleaned);
    } else {
      localStorage.removeItem(API_STORAGE_KEY);
    }
  }

  return {
    getApiBaseUrl,
    setApiBaseUrl,
    STATIC_VIDEOS_PATH: "data/videos.json",
    STATIC_CATEGORIES_PATH: "data/categories.json",
  };
})();
