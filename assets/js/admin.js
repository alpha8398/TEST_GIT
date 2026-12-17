/**
 * MyTube Admin Dashboard Controller
 * Manages authentication, URL detection, metadata fetching, live preview,
 * duplicate detection, video CRUD, and custom category management.
 */
(function () {
  const TOKEN_KEY = "mytube_admin_token";

  let videos = [];
  let categories = [];
  let editingVideoId = null;
  let pendingConfirmAction = null;

  const els = {
    apiBaseInput: document.getElementById("api-base-input"),
    saveApiBtn: document.getElementById("save-api-btn"),
    loginSection: document.getElementById("admin-login-section"),
    dashboardSection: document.getElementById("admin-dashboard-section"),
    loginForm: document.getElementById("admin-login-form"),
    loginStatus: document.getElementById("login-status"),
    usernameInput: document.getElementById("admin-username"),
    passwordInput: document.getElementById("admin-password"),
    logoutBtn: document.getElementById("admin-logout-btn"),
    adminUserLabel: document.getElementById("admin-user-label"),

    videoForm: document.getElementById("video-form"),
    formHeading: document.getElementById("video-form-heading"),
    urlInput: document.getElementById("video-url"),
    inspectBtn: document.getElementById("inspect-url-btn"),
    urlFeedback: document.getElementById("url-detection-feedback"),
    titleInput: document.getElementById("video-title"),
    descInput: document.getElementById("video-description"),
    thumbInput: document.getElementById("video-thumbnail"),
    durationInput: document.getElementById("video-duration"),
    categorySelect: document.getElementById("video-category"),
    tagsInput: document.getElementById("video-tags"),
    submitVideoBtn: document.getElementById("submit-video-btn"),
    cancelEditBtn: document.getElementById("cancel-edit-btn"),
    formStatus: document.getElementById("video-form-status"),
    previewBox: document.getElementById("admin-preview-box"),

    manageSearch: document.getElementById("manage-search-input"),
    videosTbody: document.getElementById("manage-videos-tbody"),

    categoryForm: document.getElementById("category-form"),
    newCategoryName: document.getElementById("new-category-name"),
    categoriesList: document.getElementById("manage-categories-list"),

    modalBackdrop: document.getElementById("confirm-modal-backdrop"),
    modalTitle: document.getElementById("confirm-modal-title"),
    modalMessage: document.getElementById("confirm-modal-message"),
    modalConfirmBtn: document.getElementById("confirm-modal-ok"),
    modalCancelBtn: document.getElementById("confirm-modal-cancel"),
  };

  function getToken() {
    return sessionStorage.getItem(TOKEN_KEY) || "";
  }

  function setToken(token) {
    if (token) sessionStorage.setItem(TOKEN_KEY, token);
    else sessionStorage.removeItem(TOKEN_KEY);
  }

  function getApiUrl(path) {
    const base = window.MyTubeConfig.getApiBaseUrl();
    if (!base) {
      throw new Error("Backend API URL is not configured. Enter your FastAPI URL above.");
    }
    return `${base}${path}`;
  }

  async function apiRequest(path, options = {}) {
    const url = getApiUrl(path);
    const headers = {
      "Content-Type": "application/json",
      ...(options.headers || {}),
    };
    const token = getToken();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    const resp = await fetch(url, { ...options, headers });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      if (resp.status === 401) {
        setToken("");
        showLoginView();
      }
      const msg = data.detail || data.message || `Request failed (${resp.status})`;
      throw new Error(typeof msg === "string" ? msg : JSON.stringify(msg));
    }
    return data;
  }

  function setStatus(el, msg, type = "info") {
    if (!el) return;
    if (!msg) {
      el.className = "status-banner";
      el.textContent = "";
      return;
    }
    el.className = `status-banner show ${type}`;
    el.textContent = msg;
  }

  function showLoginView() {
    els.loginSection.style.display = "block";
    els.dashboardSection.style.display = "none";
    els.logoutBtn.style.display = "none";
  }

  function showDashboardView(username) {
    els.loginSection.style.display = "none";
    els.dashboardSection.style.display = "block";
    els.logoutBtn.style.display = "inline-flex";
    if (els.adminUserLabel) els.adminUserLabel.textContent = username || "admin";
  }

  function openConfirmModal(title, message, onConfirm) {
    els.modalTitle.textContent = title;
    els.modalMessage.textContent = message;
    pendingConfirmAction = onConfirm;
    els.modalBackdrop.classList.add("open");
  }

  function closeConfirmModal() {
    pendingConfirmAction = null;
    els.modalBackdrop.classList.remove("open");
  }

  function renderPreview(rawUrl) {
    const parsed = window.MyTubeUrlParser.parseVideoUrl(rawUrl);
    if (!rawUrl.trim()) {
      els.previewBox.innerHTML = `<span>Enter a video URL to preview playback</span>`;
      setStatus(els.urlFeedback, "");
      return parsed;
    }

    if (!parsed.valid) {
      els.previewBox.innerHTML = `<span style="padding:16px;text-align:center;color:#fca5a5">${window.MyTubeUI.escapeHtml(parsed.reason)}</span>`;
      setStatus(els.urlFeedback, parsed.reason, "error");
      return parsed;
    }

    // Duplicate detection check
    const duplicate = videos.find(
      (v) =>
        v.id !== editingVideoId &&
        (v.url.trim() === rawUrl.trim() ||
          (v.platform === parsed.platform && v.source_id === parsed.sourceId && parsed.platform !== "mp4"))
    );

    if (duplicate) {
      setStatus(
        els.urlFeedback,
        `Detected ${parsed.platform.toUpperCase()} (${parsed.sourceId}) — Warning: Duplicate of "${duplicate.title}" (${duplicate.id}).`,
        "warning"
      );
    } else {
      setStatus(
        els.urlFeedback,
        `Detected platform: ${parsed.platform.toUpperCase()} | Source ID: ${parsed.sourceId}`,
        "success"
      );
    }

    if (parsed.platform === "mp4") {
      els.previewBox.innerHTML = `<video src="${window.MyTubeUI.escapeHtml(rawUrl)}" controls playsinline preload="metadata"></video>`;
    } else {
      els.previewBox.innerHTML = `<iframe src="${window.MyTubeUI.escapeHtml(parsed.embedUrl)}" allowfullscreen title="Video preview"></iframe>`;
    }

    if (!els.thumbInput.value.trim() && parsed.defaultThumbnail) {
      els.thumbInput.value = parsed.defaultThumbnail;
    }

    return parsed;
  }

  async function inspectUrlMetadata() {
    const rawUrl = els.urlInput.value.trim();
    const parsed = renderPreview(rawUrl);
    if (!parsed.valid) return;

    try {
      els.inspectBtn.disabled = true;
      els.inspectBtn.textContent = "Fetching...";
      const info = await apiRequest("/api/videos/inspect", {
        method: "POST",
        body: JSON.stringify({ url: rawUrl }),
      });

      if (info.title && !els.titleInput.value.trim()) {
        els.titleInput.value = info.title;
      }
      if (info.thumbnail && !els.thumbInput.value.trim()) {
        els.thumbInput.value = info.thumbnail;
      }
      if (info.duplicate) {
        setStatus(
          els.urlFeedback,
          `Duplicate video detected: "${info.duplicate_title}" (${info.duplicate_id}).`,
          "warning"
        );
      } else {
        window.MyTubeUI.showToast(`Metadata loaded for ${info.platform.toUpperCase()}`, "success");
      }
    } catch (err) {
      window.MyTubeUI.showToast(err.message, "error");
    } finally {
      els.inspectBtn.disabled = false;
      els.inspectBtn.textContent = "Fetch Metadata";
    }
  }

  function renderCategoryControls() {
    const editableCats = categories.filter((c) => c.id !== "all");
    els.categorySelect.innerHTML = editableCats
      .map(
        (c) =>
          `<option value="${window.MyTubeUI.escapeHtml(c.id)}">${window.MyTubeUI.escapeHtml(c.name)}</option>`
      )
      .join("");

    els.categoriesList.innerHTML = categories
      .map(
        (cat) => `
        <div style="display:flex;align-items:center;justify-content:space-between;padding:8px 0;border-bottom:1px solid var(--border-subtle)">
          <div>
            <strong>${window.MyTubeUI.escapeHtml(cat.name)}</strong>
            <span style="color:var(--text-muted);font-size:0.8rem;margin-left:6px">(${window.MyTubeUI.escapeHtml(cat.id)})</span>
          </div>
          ${
            cat.is_system
              ? `<span class="category-tag-pill">System</span>`
              : `<button type="button" class="btn btn-danger btn-sm delete-cat-btn" data-id="${window.MyTubeUI.escapeHtml(cat.id)}" data-name="${window.MyTubeUI.escapeHtml(cat.name)}">Delete</button>`
          }
        </div>
      `
      )
      .join("");

    els.categoriesList.querySelectorAll(".delete-cat-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const catId = btn.dataset.id;
        const catName = btn.dataset.name;
        openConfirmModal(
          "Delete Category",
          `Are you sure you want to delete the "${catName}" category?`,
          async () => {
            await apiRequest(`/api/categories/${encodeURIComponent(catId)}`, { method: "DELETE" });
            window.MyTubeUI.showToast(`Category "${catName}" deleted`, "success");
            await loadAdminData();
          }
        );
      });
    });
  }

  function renderVideosTable() {
    const query = (els.manageSearch.value || "").trim();
    const filtered = window.MyTubeData.filterVideos(videos, { query });
    const catMap = Object.fromEntries(categories.map((c) => [c.id, c.name]));

    if (filtered.length === 0) {
      els.videosTbody.innerHTML = `<tr><td colspan="5" style="text-align:center;color:var(--text-secondary);padding:20px">No videos found.</td></tr>`;
      return;
    }

    els.videosTbody.innerHTML = filtered
      .map(
        (v) => `
        <tr>
          <td>
            <div style="font-weight:600">${window.MyTubeUI.escapeHtml(v.title)}</div>
            <div style="font-size:0.78rem;color:var(--text-muted)">${window.MyTubeUI.escapeHtml(v.id)}</div>
          </td>
          <td><span class="category-tag-pill">${window.MyTubeUI.escapeHtml((v.platform || "").toUpperCase())}</span></td>
          <td>${window.MyTubeUI.escapeHtml(catMap[v.category] || v.category)}</td>
          <td>${window.MyTubeUI.escapeHtml((v.tags || []).join(", "))}</td>
          <td style="white-space:nowrap">
            <a href="watch.html?id=${encodeURIComponent(v.id)}" class="btn btn-secondary btn-sm">Watch</a>
            <button type="button" class="btn btn-secondary btn-sm edit-video-btn" data-id="${window.MyTubeUI.escapeHtml(v.id)}">Edit</button>
            <button type="button" class="btn btn-danger btn-sm delete-video-btn" data-id="${window.MyTubeUI.escapeHtml(v.id)}" data-title="${window.MyTubeUI.escapeHtml(v.title)}">Delete</button>
          </td>
        </tr>
      `
      )
      .join("");

    els.videosTbody.querySelectorAll(".edit-video-btn").forEach((btn) => {
      btn.addEventListener("click", () => startEditVideo(btn.dataset.id));
    });

    els.videosTbody.querySelectorAll(".delete-video-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.id;
        const title = btn.dataset.title;
        openConfirmModal(
          "Confirm Video Deletion",
          `Delete "${title}" (${id})? This will update videos.json in your repository.`,
          async () => {
            const res = await apiRequest(`/api/videos/${encodeURIComponent(id)}`, {
              method: "DELETE",
            });
            window.MyTubeUI.showToast(res.sync_message || "Video deleted", "success");
            if (editingVideoId === id) resetVideoForm();
            await loadAdminData();
          }
        );
      });
    });
  }

  function startEditVideo(videoId) {
    const video = videos.find((v) => v.id === videoId);
    if (!video) return;
    editingVideoId = video.id;
    els.formHeading.textContent = `Edit Video (${video.id})`;
    els.submitVideoBtn.textContent = "Save Changes";
    els.cancelEditBtn.style.display = "inline-flex";

    els.urlInput.value = video.url;
    els.titleInput.value = video.title;
    els.descInput.value = video.description || "";
    els.thumbInput.value = video.thumbnail || "";
    els.durationInput.value = video.duration || "";
    els.categorySelect.value = video.category || "tutorials";
    els.tagsInput.value = (video.tags || []).join(", ");

    renderPreview(video.url);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function resetVideoForm() {
    editingVideoId = null;
    els.formHeading.textContent = "Add New Video";
    els.submitVideoBtn.textContent = "Add Video & Sync";
    els.cancelEditBtn.style.display = "none";
    els.videoForm.reset();
    renderPreview("");
    setStatus(els.formStatus, "");
  }

  async function loadAdminData() {
    const [vidData, catData] = await Promise.all([
      apiRequest("/api/videos"),
      apiRequest("/api/categories"),
    ]);
    videos = vidData.videos || [];
    categories = catData.categories || [];
    renderCategoryControls();
    renderVideosTable();
  }

  async function checkSession() {
    const token = getToken();
    if (!token) {
      showLoginView();
      return;
    }
    try {
      const me = await apiRequest("/api/auth/me");
      showDashboardView(me.username);
      await loadAdminData();
    } catch {
      showLoginView();
    }
  }

  function bindEvents() {
    els.apiBaseInput.value = window.MyTubeConfig.getApiBaseUrl();
    els.saveApiBtn.addEventListener("click", () => {
      window.MyTubeConfig.setApiBaseUrl(els.apiBaseInput.value);
      window.MyTubeUI.showToast("Backend API URL updated", "success");
      checkSession();
    });

    els.loginForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      setStatus(els.loginStatus, "");
      try {
        const res = await apiRequest("/api/auth/login", {
          method: "POST",
          body: JSON.stringify({
            username: els.usernameInput.value.trim(),
            password: els.passwordInput.value,
          }),
        });
        setToken(res.access_token);
        showDashboardView(res.username);
        els.passwordInput.value = "";
        await loadAdminData();
        window.MyTubeUI.showToast("Signed in to Admin Dashboard", "success");
      } catch (err) {
        setStatus(els.loginStatus, err.message, "error");
      }
    });

    els.logoutBtn.addEventListener("click", () => {
      setToken("");
      showLoginView();
      window.MyTubeUI.showToast("Logged out");
    });

    els.urlInput.addEventListener("input", () => renderPreview(els.urlInput.value));
    els.inspectBtn.addEventListener("click", inspectUrlMetadata);
    els.cancelEditBtn.addEventListener("click", resetVideoForm);
    els.manageSearch.addEventListener("input", renderVideosTable);

    els.videoForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      setStatus(els.formStatus, "");
      const payload = {
        url: els.urlInput.value.trim(),
        title: els.titleInput.value.trim(),
        description: els.descInput.value.trim(),
        thumbnail: els.thumbInput.value.trim(),
        duration: els.durationInput.value.trim(),
        category: els.categorySelect.value,
        tags: els.tagsInput.value
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean),
      };

      try {
        els.submitVideoBtn.disabled = true;
        let res;
        if (editingVideoId) {
          res = await apiRequest(`/api/videos/${encodeURIComponent(editingVideoId)}`, {
            method: "PUT",
            body: JSON.stringify(payload),
          });
        } else {
          res = await apiRequest("/api/videos", {
            method: "POST",
            body: JSON.stringify(payload),
          });
        }
        resetVideoForm();
        setStatus(els.formStatus, res.sync_message || "Saved successfully.", "success");
        window.MyTubeUI.showToast("Library updated!", "success");
        await loadAdminData();
      } catch (err) {
        setStatus(els.formStatus, err.message, "error");
      } finally {
        els.submitVideoBtn.disabled = false;
      }
    });

    els.categoryForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const name = els.newCategoryName.value.trim();
      if (!name) return;
      try {
        const res = await apiRequest("/api/categories", {
          method: "POST",
          body: JSON.stringify({ name }),
        });
        els.newCategoryName.value = "";
        window.MyTubeUI.showToast(res.sync_message || `Category "${name}" added`, "success");
        await loadAdminData();
      } catch (err) {
        window.MyTubeUI.showToast(err.message, "error");
      }
    });

    els.modalCancelBtn.addEventListener("click", closeConfirmModal);
    els.modalConfirmBtn.addEventListener("click", async () => {
      if (!pendingConfirmAction) return;
      const action = pendingConfirmAction;
      closeConfirmModal();
      try {
        await action();
      } catch (err) {
        window.MyTubeUI.showToast(err.message, "error");
      }
    });
  }

  document.addEventListener("DOMContentLoaded", () => {
    window.MyTubeUI.initSidebarToggle();
    bindEvents();
    checkSession();
  });
})();
