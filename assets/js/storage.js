/**
 * MyTube User State Storage Service (LocalStorage-backed)
 * Designed behind an adapter-friendly API so cloud sync can be plugged in later.
 */
window.MyTubeStorage = (function () {
  const STORAGE_KEY = "mytube_user_state_v1";

  const DEFAULT_STATE = {
    version: 1,
    history: [], // [{ id, watchedAt, count }]
    watchLater: [], // [videoId]
    likes: [], // [videoId]
    searchHistory: [], // [query]
    preferences: {
      autoplay: true,
      preferredCategories: [],
    },
  };

  function readState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return structuredClone(DEFAULT_STATE);
      const parsed = JSON.parse(raw);
      return {
        ...structuredClone(DEFAULT_STATE),
        ...parsed,
        preferences: {
          ...DEFAULT_STATE.preferences,
          ...(parsed.preferences || {}),
        },
      };
    } catch {
      return structuredClone(DEFAULT_STATE);
    }
  }

  function writeState(state) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    window.dispatchEvent(new CustomEvent("mytube:state-changed", { detail: state }));
  }

  function getState() {
    return readState();
  }

  function addToHistory(videoId) {
    if (!videoId) return;
    const state = readState();
    const existing = state.history.find((item) => item.id === videoId);
    const nextCount = existing ? existing.count + 1 : 1;
    state.history = [
      { id: videoId, watchedAt: new Date().toISOString(), count: nextCount },
      ...state.history.filter((item) => item.id !== videoId),
    ].slice(0, 100);
    writeState(state);
  }

  function clearHistory() {
    const state = readState();
    state.history = [];
    writeState(state);
  }

  function getHistoryIds() {
    return readState().history.map((item) => item.id);
  }

  function toggleWatchLater(videoId) {
    const state = readState();
    const exists = state.watchLater.includes(videoId);
    state.watchLater = exists
      ? state.watchLater.filter((id) => id !== videoId)
      : [videoId, ...state.watchLater];
    writeState(state);
    return !exists;
  }

  function isWatchLater(videoId) {
    return readState().watchLater.includes(videoId);
  }

  function toggleLike(videoId) {
    const state = readState();
    const exists = state.likes.includes(videoId);
    state.likes = exists
      ? state.likes.filter((id) => id !== videoId)
      : [videoId, ...state.likes];
    writeState(state);
    return !exists;
  }

  function isLiked(videoId) {
    return readState().likes.includes(videoId);
  }

  function addSearchHistory(query) {
    const cleaned = (query || "").trim();
    if (!cleaned) return;
    const state = readState();
    state.searchHistory = [
      cleaned,
      ...state.searchHistory.filter((q) => q.toLowerCase() !== cleaned.toLowerCase()),
    ].slice(0, 10);
    writeState(state);
  }

  function clearSearchHistory() {
    const state = readState();
    state.searchHistory = [];
    writeState(state);
  }

  function getAutoplay() {
    return Boolean(readState().preferences.autoplay);
  }

  function setAutoplay(enabled) {
    const state = readState();
    state.preferences.autoplay = Boolean(enabled);
    writeState(state);
  }

  function exportUserData() {
    return JSON.stringify(readState(), null, 2);
  }

  function importUserData(jsonString) {
    const parsed = JSON.parse(jsonString);
    if (!parsed || typeof parsed !== "object") {
      throw new Error("Invalid user state JSON");
    }
    writeState({
      ...structuredClone(DEFAULT_STATE),
      ...parsed,
    });
  }

  return {
    getState,
    addToHistory,
    clearHistory,
    getHistoryIds,
    toggleWatchLater,
    isWatchLater,
    toggleLike,
    isLiked,
    addSearchHistory,
    clearSearchHistory,
    getAutoplay,
    setAutoplay,
    exportUserData,
    importUserData,
  };
})();
