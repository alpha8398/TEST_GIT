/**
 * MyTube Home Page Controller
 * Handles Home feed (Recommended, Recently Added, All/Filtered), History, Watch Later,
 * Liked Videos, Search, and Category Filtering.
 */
(function () {
  let allVideos = [];
  let allCategories = [];
  let categoryMap = {};
  let currentView = "home"; // home | history | watch-later | liked
  let activeCategory = "all";
  let searchQuery = "";

  const els = {
    categoryBar: document.getElementById("category-bar"),
    sidebarCategories: document.getElementById("sidebar-categories-list"),
    mainSections: document.getElementById("home-sections-container"),
    searchInput: document.getElementById("global-search-input"),
    historyBadge: document.getElementById("badge-history"),
    watchLaterBadge: document.getElementById("badge-watch-later"),
    likesBadge: document.getElementById("badge-likes"),
  };

  function readQueryParams() {
    const params = new URLSearchParams(window.location.search);
    const viewParam = params.get("view");
    const catParam = params.get("category");
    const qParam = params.get("q");
    if (["home", "history", "watch-later", "liked"].includes(viewParam)) {
      currentView = viewParam;
    }
    if (catParam) activeCategory = catParam;
    if (qParam) {
      searchQuery = qParam;
      if (els.searchInput) els.searchInput.value = qParam;
    }
  }

  function updateSidebarBadges() {
    const state = window.MyTubeStorage.getState();
    if (els.historyBadge) els.historyBadge.textContent = state.history.length;
    if (els.watchLaterBadge) els.watchLaterBadge.textContent = state.watchLater.length;
    if (els.likesBadge) els.likesBadge.textContent = state.likes.length;

    document.querySelectorAll("[data-nav-view]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.navView === currentView);
    });
  }

  function renderCategories() {
    categoryMap = Object.fromEntries(allCategories.map((c) => [c.id, c.name]));

    if (els.categoryBar) {
      els.categoryBar.innerHTML = allCategories
        .map(
          (cat) => `
          <button type="button" class="category-chip ${activeCategory === cat.id ? "active" : ""}" data-cat="${window.MyTubeUI.escapeHtml(cat.id)}">
            ${window.MyTubeUI.escapeHtml(cat.name)}
          </button>`
        )
        .join("");

      els.categoryBar.querySelectorAll(".category-chip").forEach((chip) => {
        chip.addEventListener("click", () => {
          activeCategory = chip.dataset.cat;
          currentView = "home";
          renderCategories();
          renderPage();
        });
      });
    }

    if (els.sidebarCategories) {
      const customCats = allCategories.filter((c) => c.id !== "all");
      els.sidebarCategories.innerHTML = customCats
        .map(
          (cat) => `
          <button type="button" class="sidebar-link ${activeCategory === cat.id && currentView === "home" ? "active" : ""}" data-sidebar-cat="${window.MyTubeUI.escapeHtml(cat.id)}">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 6h16M4 12h16M4 18h10"/></svg>
            <span>${window.MyTubeUI.escapeHtml(cat.name)}</span>
          </button>`
        )
        .join("");

      els.sidebarCategories.querySelectorAll("[data-sidebar-cat]").forEach((btn) => {
        btn.addEventListener("click", () => {
          activeCategory = btn.dataset.sidebarCat;
          currentView = "home";
          document.body.classList.remove("sidebar-mobile-open");
          renderCategories();
          renderPage();
        });
      });
    }
  }

  function createGridSection(title, subtitle, videos, { emptyTitle, emptyMsg, extraHeaderHtml = "" } = {}) {
    const section = document.createElement("section");
    section.className = "section-block";

    const header = document.createElement("div");
    header.className = "section-header";
    header.innerHTML = `
      <div>
        <h2 class="section-title">${window.MyTubeUI.escapeHtml(title)}</h2>
        ${subtitle ? `<div class="section-subtitle">${window.MyTubeUI.escapeHtml(subtitle)}</div>` : ""}
      </div>
      ${extraHeaderHtml}
    `;
    section.appendChild(header);

    if (!videos || videos.length === 0) {
      const empty = document.createElement("div");
      empty.className = "empty-state";
      empty.innerHTML = `
        <h3>${window.MyTubeUI.escapeHtml(emptyTitle || "No videos found")}</h3>
        <p>${window.MyTubeUI.escapeHtml(emptyMsg || "Try adjusting your search or category filter.")}</p>
        ${
          searchQuery || activeCategory !== "all"
            ? `<button type="button" class="btn btn-secondary btn-sm reset-filters-btn">Reset Filters</button>`
            : ""
        }
      `;
      const resetBtn = empty.querySelector(".reset-filters-btn");
      if (resetBtn) {
        resetBtn.addEventListener("click", () => {
          searchQuery = "";
          activeCategory = "all";
          if (els.searchInput) els.searchInput.value = "";
          renderCategories();
          renderPage();
        });
      }
      section.appendChild(empty);
      return section;
    }

    const grid = document.createElement("div");
    grid.className = "video-grid";
    videos.forEach((video) => grid.appendChild(window.MyTubeUI.renderVideoCard(video, categoryMap)));
    section.appendChild(grid);
    return section;
  }

  function renderPage() {
    if (window.MyTubeConfig.PRIVATE_LIBRARY_MODE && !window.MyTubeConfig.getAuthToken()) {
      showGate();
      return;
    }
    updateSidebarBadges();
    els.mainSections.innerHTML = "";
    const state = window.MyTubeStorage.getState();

    // Library Views (History / Watch Later / Liked)
    if (currentView !== "home") {
      els.categoryBar.style.display = "none";
      const videoById = new Map(allVideos.map((v) => [v.id, v]));

      if (currentView === "history") {
        const list = state.history.map((h) => videoById.get(h.id)).filter(Boolean);
        const filtered = searchQuery ? window.MyTubeData.filterVideos(list, { query: searchQuery }) : list;
        const clearBtnHtml =
          list.length > 0
            ? `<button type="button" class="btn btn-danger btn-sm" id="clear-history-btn">Clear History</button>`
            : "";
        els.mainSections.appendChild(
          createGridSection("Watch History", `${filtered.length} video(s)`, filtered, {
            emptyTitle: "Your watch history is empty",
            emptyMsg: "Videos you play on MyTube will appear here.",
            extraHeaderHtml: clearBtnHtml,
          })
        );
        const clearBtn = document.getElementById("clear-history-btn");
        if (clearBtn) {
          clearBtn.addEventListener("click", () => {
            window.MyTubeStorage.clearHistory();
            window.MyTubeUI.showToast("Watch history cleared");
            renderPage();
          });
        }
        return;
      }

      if (currentView === "watch-later") {
        const list = state.watchLater.map((id) => videoById.get(id)).filter(Boolean);
        const filtered = searchQuery ? window.MyTubeData.filterVideos(list, { query: searchQuery }) : list;
        els.mainSections.appendChild(
          createGridSection("Watch Later", `${filtered.length} saved video(s)`, filtered, {
            emptyTitle: "No saved videos yet",
            emptyMsg: "Click the clock icon on any video card to save it for later.",
          })
        );
        return;
      }

      if (currentView === "liked") {
        const list = state.likes.map((id) => videoById.get(id)).filter(Boolean);
        const filtered = searchQuery ? window.MyTubeData.filterVideos(list, { query: searchQuery }) : list;
        els.mainSections.appendChild(
          createGridSection("Liked Videos", `${filtered.length} liked video(s)`, filtered, {
            emptyTitle: "No liked videos yet",
            emptyMsg: "Like videos while browsing or watching to build your favorites.",
          })
        );
        return;
      }
    }

    // Home View
    els.categoryBar.style.display = "flex";
    const filtered = window.MyTubeData.filterVideos(allVideos, {
      query: searchQuery,
      category: activeCategory,
    });

    if (searchQuery || activeCategory !== "all") {
      const catName = categoryMap[activeCategory] || activeCategory;
      const heading = searchQuery
        ? `Search results for "${searchQuery}"`
        : `${catName} Videos`;
      els.mainSections.appendChild(
        createGridSection(heading, `${filtered.length} matching video(s)`, filtered, {
          emptyTitle: "No matching videos",
          emptyMsg: "No videos matched your query or category filter.",
        })
      );
      return;
    }

    // 1. Recommended For You
    const recommended = window.MyTubeRecommendations.getRecommendations({
      videos: allVideos,
      userState: state,
      limit: 4,
    });
    if (recommended.length > 0) {
      els.mainSections.appendChild(
        createGridSection("Recommended For You", "Personalized from your watch history, likes, and tags", recommended)
      );
    }

    // 2. Recently Added
    const recent = window.MyTubeData.sortRecentlyAdded(allVideos).slice(0, 4);
    if (recent.length > 0) {
      els.mainSections.appendChild(
        createGridSection("Recently Added", "Latest videos in your personal library", recent)
      );
    }

    // 3. Full Library
    els.mainSections.appendChild(
      createGridSection("All Videos", `${allVideos.length} total videos`, allVideos, {
        emptyTitle: "Your MyTube library is empty",
        emptyMsg: "Add videos through the Admin Dashboard or Telegram Bot.",
      })
    );
  }

  function bindSidebarNav() {
    document.querySelectorAll("[data-nav-view]").forEach((btn) => {
      btn.addEventListener("click", () => {
        currentView = btn.dataset.navView;
        if (currentView === "home") activeCategory = "all";
        document.body.classList.remove("sidebar-mobile-open");
        renderCategories();
        renderPage();
      });
    });
  }

  async function loadAndRenderLibrary() {
    const [videos, categories] = await Promise.all([
      window.MyTubeData.loadVideos(true),
      window.MyTubeData.loadCategories(true),
    ]);
    allVideos = videos;
    allCategories = categories;
    window.MyTubeUI.syncNavbarAuth(true, showGate);
    renderCategories();
    renderPage();
  }

  function showGate(errorMessage = "") {
    allVideos = [];
    allCategories = [];
    window.MyTubeUI.syncNavbarAuth(false);
    if (els.categoryBar) els.categoryBar.style.display = "none";
    window.MyTubeUI.renderLoginGate(els.mainSections, {
      errorMessage,
      onAuthenticated: loadAndRenderLibrary,
    });
  }

  async function init() {
    readQueryParams();
    window.MyTubeUI.initSidebarToggle();
    window.MyTubeUI.initSearchBar({
      onSearch: (q) => {
        searchQuery = q;
        currentView = "home";
        renderPage();
      },
    });
    bindSidebarNav();

    try {
      await loadAndRenderLibrary();
    } catch (err) {
      if (err.code === "AUTH_REQUIRED") {
        showGate();
      } else {
        els.mainSections.innerHTML = `
          <div class="empty-state">
            <h3>Unable to load video library</h3>
            <p>${window.MyTubeUI.escapeHtml(err.message)}</p>
          </div>
        `;
      }
    }

    window.addEventListener("mytube:state-changed", updateSidebarBadges);
  }

  document.addEventListener("DOMContentLoaded", init);
})();
