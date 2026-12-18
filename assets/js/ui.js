/**
 * MyTube Shared UI Components (Navbar, Sidebar, Video Cards, Toasts)
 */
window.MyTubeUI = (function () {
  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function showToast(message, type = "info") {
    let container = document.getElementById("toast-container");
    if (!container) {
      container = document.createElement("div");
      container.id = "toast-container";
      container.className = "toast-container";
      document.body.appendChild(container);
    }
    const toast = document.createElement("div");
    toast.className = `toast ${type}`;
    toast.textContent = message;
    container.appendChild(toast);
    setTimeout(() => toast.remove(), 3400);
  }

  function initSidebarToggle() {
    const menuBtn = document.getElementById("sidebar-toggle-btn");
    const backdrop = document.getElementById("sidebar-backdrop");
    if (!menuBtn) return;

    const isMobile = () => window.innerWidth <= 820;

    menuBtn.addEventListener("click", () => {
      if (isMobile()) {
        document.body.classList.toggle("sidebar-mobile-open");
      } else {
        document.body.classList.toggle("sidebar-collapsed");
        localStorage.setItem(
          "mytube_sidebar_collapsed",
          document.body.classList.contains("sidebar-collapsed") ? "1" : "0"
        );
      }
    });

    if (backdrop) {
      backdrop.addEventListener("click", () => {
        document.body.classList.remove("sidebar-mobile-open");
      });
    }

    if (!isMobile() && localStorage.getItem("mytube_sidebar_collapsed") === "1") {
      document.body.classList.add("sidebar-collapsed");
    }
  }

  function initSearchBar({ onSearch } = {}) {
    const form = document.getElementById("global-search-form");
    const input = document.getElementById("global-search-input");
    const clearBtn = document.getElementById("search-clear-btn");
    const dropdown = document.getElementById("search-history-dropdown");
    if (!form || !input) return;

    const syncClearButton = () => {
      if (clearBtn) {
        clearBtn.classList.toggle("visible", input.value.trim().length > 0);
      }
    };

    const renderDropdown = () => {
      if (!dropdown) return;
      const history = window.MyTubeStorage.getState().searchHistory || [];
      if (history.length === 0) {
        dropdown.classList.remove("open");
        dropdown.innerHTML = "";
        return;
      }
      dropdown.innerHTML = `
        <div class="search-history-header">
          <span>Recent searches</span>
          <button type="button" id="clear-search-history-btn" style="color:var(--accent-blue)">Clear</button>
        </div>
        ${history
          .map(
            (q) => `
          <button type="button" class="search-history-item" data-query="${escapeHtml(q)}">
            <span>${escapeHtml(q)}</span>
            <span style="color:var(--text-muted);font-size:0.78rem">Search</span>
          </button>`
          )
          .join("")}
      `;
      dropdown.classList.add("open");

      dropdown.querySelectorAll(".search-history-item").forEach((btn) => {
        btn.addEventListener("click", () => {
          input.value = btn.dataset.query || "";
          syncClearButton();
          dropdown.classList.remove("open");
          executeSearch(input.value);
        });
      });

      const clearHistBtn = document.getElementById("clear-search-history-btn");
      if (clearHistBtn) {
        clearHistBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          window.MyTubeStorage.clearSearchHistory();
          dropdown.classList.remove("open");
        });
      }
    };

    const executeSearch = (query) => {
      const q = query.trim();
      if (q) window.MyTubeStorage.addSearchHistory(q);
      if (onSearch) {
        onSearch(q);
      } else {
        const target = q ? `index.html?q=${encodeURIComponent(q)}` : "index.html";
        window.location.href = target;
      }
    };

    input.addEventListener("focus", renderDropdown);
    input.addEventListener("input", () => {
      syncClearButton();
      if (onSearch && input.value.trim() === "") {
        onSearch("");
      }
    });

    document.addEventListener("click", (e) => {
      if (dropdown && !form.contains(e.target) && !dropdown.contains(e.target)) {
        dropdown.classList.remove("open");
      }
    });

    if (clearBtn) {
      clearBtn.addEventListener("click", () => {
        input.value = "";
        syncClearButton();
        input.focus();
        if (onSearch) onSearch("");
      });
    }

    form.addEventListener("submit", (e) => {
      e.preventDefault();
      if (dropdown) dropdown.classList.remove("open");
      executeSearch(input.value);
    });

    syncClearButton();
  }

  function renderVideoCard(video, categoryMap = {}) {
    const thumbUrl = window.MyTubeUrlParser.getThumbnailUrl(video);
    const isSaved = window.MyTubeStorage.isWatchLater(video.id);
    const isLiked = window.MyTubeStorage.isLiked(video.id);
    const categoryLabel = categoryMap[video.category] || video.category || "Uncategorized";
    const watchHref = `watch.html?id=${encodeURIComponent(video.id)}`;
    const dateLabel = window.MyTubeData.formatDate(video.created_at);

    const card = document.createElement("article");
    card.className = "video-card";
    card.innerHTML = `
      <a href="${watchHref}" class="thumb-wrapper" aria-label="Watch ${escapeHtml(video.title)}">
        ${
          thumbUrl
            ? `<img class="thumb-img" src="${escapeHtml(thumbUrl)}" alt="${escapeHtml(video.title)}" loading="lazy" />`
            : `<div class="thumb-fallback">
                <svg width="36" height="36" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>
                <span>${escapeHtml((video.platform || "video").toUpperCase())}</span>
              </div>`
        }
        <span class="platform-badge">${escapeHtml(video.platform || "video")}</span>
        ${video.duration ? `<span class="duration-badge">${escapeHtml(video.duration)}</span>` : ""}
      </a>
      <div class="card-body">
        <div class="card-info">
          <a href="${watchHref}" class="card-title">${escapeHtml(video.title)}</a>
          <div class="card-meta">
            <span class="category-tag-pill">${escapeHtml(categoryLabel)}</span>
            ${dateLabel ? `<span>• ${escapeHtml(dateLabel)}</span>` : ""}
          </div>
        </div>
        <div class="card-actions">
          <button type="button" class="card-action-btn watch-later-btn ${isSaved ? "active-blue" : ""}" data-id="${escapeHtml(video.id)}" title="Watch Later" aria-label="Save to Watch Later">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15 14"/>
            </svg>
          </button>
          <button type="button" class="card-action-btn like-btn ${isLiked ? "active" : ""}" data-id="${escapeHtml(video.id)}" title="Like Video" aria-label="Like video">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="${isLiked ? "currentColor" : "none"}" stroke="currentColor" stroke-width="2">
              <path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/>
            </svg>
          </button>
        </div>
      </div>
    `;

    // Image fallback if thumbnail fails to load
    const img = card.querySelector(".thumb-img");
    if (img) {
      img.addEventListener("error", () => {
        const wrapper = img.parentElement;
        img.remove();
        const fallback = document.createElement("div");
        fallback.className = "thumb-fallback";
        fallback.innerHTML = `<svg width="36" height="36" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg><span>${escapeHtml((video.platform || "video").toUpperCase())}</span>`;
        wrapper.prepend(fallback);
      });
    }

    card.querySelector(".watch-later-btn").addEventListener("click", (e) => {
      e.preventDefault();
      const added = window.MyTubeStorage.toggleWatchLater(video.id);
      e.currentTarget.classList.toggle("active-blue", added);
      showToast(added ? "Added to Watch Later" : "Removed from Watch Later");
    });

    card.querySelector(".like-btn").addEventListener("click", (e) => {
      e.preventDefault();
      const liked = window.MyTubeStorage.toggleLike(video.id);
      e.currentTarget.classList.toggle("active", liked);
      const svg = e.currentTarget.querySelector("svg");
      if (svg) svg.setAttribute("fill", liked ? "currentColor" : "none");
      showToast(liked ? "Added to Liked Videos" : "Removed from Liked Videos");
    });

    return card;
  }

  function syncNavbarAuth(isAuthenticated, onLogout) {
    const logoutBtn = document.getElementById("navbar-logout-btn");
    if (!logoutBtn) return;
    logoutBtn.style.display = isAuthenticated ? "inline-flex" : "none";
    logoutBtn.onclick = () => {
      window.MyTubeData.logoutAdmin();
      showToast("Signed out");
      if (onLogout) onLogout();
      else window.location.reload();
    };
  }

  function renderLoginGate(containerEl, { onAuthenticated, errorMessage = "" } = {}) {
    if (!containerEl) return;
    const savedApi = window.MyTubeConfig.getApiBaseUrl();
    containerEl.innerHTML = `
      <section class="panel" style="max-width:460px;margin:36px auto">
        <h2 style="margin-top:0">Private Library Sign In</h2>
        <p style="color:var(--text-secondary);margin-top:0">
          This MyTube library is restricted. Sign in with your Admin credentials to browse and watch uploaded videos.
        </p>
        <div id="gate-login-status" class="status-banner ${errorMessage ? "show error" : ""}">${escapeHtml(errorMessage)}</div>
        <form id="gate-login-form">
          <div class="form-group">
            <label for="gate-api-url" class="form-label">Backend FastAPI URL</label>
            <input type="url" id="gate-api-url" class="form-control" value="${escapeHtml(savedApi)}" placeholder="http://127.0.0.1:8000" required />
          </div>
          <div class="form-group">
            <label for="gate-username" class="form-label">Admin Username</label>
            <input type="text" id="gate-username" class="form-control" required autocomplete="username" />
          </div>
          <div class="form-group">
            <label for="gate-password" class="form-label">Password</label>
            <input type="password" id="gate-password" class="form-control" required autocomplete="current-password" />
          </div>
          <button type="submit" id="gate-submit-btn" class="btn btn-primary" style="width:100%">Unlock Library</button>
        </form>
      </section>
    `;

    const form = document.getElementById("gate-login-form");
    const statusEl = document.getElementById("gate-login-status");
    const submitBtn = document.getElementById("gate-submit-btn");

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      statusEl.className = "status-banner";
      statusEl.textContent = "";
      submitBtn.disabled = true;
      submitBtn.textContent = "Signing in...";

      try {
        await window.MyTubeData.loginAdmin(
          document.getElementById("gate-username").value,
          document.getElementById("gate-password").value,
          document.getElementById("gate-api-url").value
        );
        showToast("Library unlocked", "success");
        if (onAuthenticated) await onAuthenticated();
      } catch (err) {
        statusEl.className = "status-banner show error";
        statusEl.textContent = err.message;
      } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = "Unlock Library";
      }
    });
  }

  return {
    escapeHtml,
    showToast,
    initSidebarToggle,
    initSearchBar,
    renderVideoCard,
    syncNavbarAuth,
    renderLoginGate,
  };
})();
