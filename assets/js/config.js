/**
 * MyTube Frontend Configuration & Shared Auth Token Store
 * In PRIVATE_LIBRARY_MODE, authentication is required on Home, Watch, and Admin pages.
 */
window.MyTubeConfig = (function () {
  const API_STORAGE_KEY = "mytube_api_base_url";
  const TOKEN_STORAGE_KEY = "mytube_admin_token";

  // Set your production FastAPI URL here before deploying to GitHub Pages (optional):
  const DEFAULT_PROD_API_URL = "";

  // Require Admin JWT login before viewing or playing any videos
  const PRIVATE_LIBRARY_MODE = true;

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

  function getAuthToken() {
    return sessionStorage.getItem(TOKEN_STORAGE_KEY) || "";
  }

  function setAuthToken(token) {
    if (token) sessionStorage.setItem(TOKEN_STORAGE_KEY, token);
    else sessionStorage.removeItem(TOKEN_STORAGE_KEY);
  }

  function clearAuthToken() {
    sessionStorage.removeItem(TOKEN_STORAGE_KEY);
  }

  return {
    PRIVATE_LIBRARY_MODE,
    getApiBaseUrl,
    setApiBaseUrl,
    getAuthToken,
    setAuthToken,
    clearAuthToken,
    STATIC_VIDEOS_PATH: "data/videos.json",
    STATIC_CATEGORIES_PATH: "data/categories.json",
  };
})();
