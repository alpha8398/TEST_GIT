/**
 * MyTube Watch Page & Multi-Source Video Player Controller
 * Supports YouTube IFrame API, Google Drive Preview, Direct MP4/WebM/Ogg, and Vimeo.
 */
(function () {
  let allVideos = [];
  let categoryMap = {};
  let currentVideo = null;
  let recommendations = [];
  let ytPlayer = null;
  let htmlVideoEl = null;
  let ytProgressTimer = null;
  let autoplayCountdownTimer = null;

  const els = {
    playerStage: document.getElementById("player-stage"),
    driveNotice: document.getElementById("drive-access-banner"),
    driveOpenLink: document.getElementById("drive-open-link"),
    controlsBar: document.getElementById("player-controls-bar"),
    playPauseBtn: document.getElementById("ctrl-play-pause"),
    progressInput: document.getElementById("ctrl-progress"),
    timeLabel: document.getElementById("ctrl-time"),
    volumeInput: document.getElementById("ctrl-volume"),
    speedSelect: document.getElementById("ctrl-speed"),
    fullscreenBtn: document.getElementById("ctrl-fullscreen"),
    nextBtn: document.getElementById("ctrl-next"),
    autoplayToggle: document.getElementById("ctrl-autoplay"),
    videoTitle: document.getElementById("watch-title"),
    videoMeta: document.getElementById("watch-meta"),
    videoDescription: document.getElementById("watch-description"),
    videoTags: document.getElementById("watch-tags"),
    likeBtn: document.getElementById("watch-like-btn"),
    watchLaterBtn: document.getElementById("watch-later-btn"),
    recList: document.getElementById("watch-recommendations-list"),
    autoplayBanner: document.getElementById("autoplay-countdown-banner"),
    historyBadge: document.getElementById("badge-history"),
    watchLaterBadge: document.getElementById("badge-watch-later"),
    likesBadge: document.getElementById("badge-likes"),
  };

  function formatSeconds(sec) {
    const s = Math.max(0, Math.floor(sec || 0));
    const hrs = Math.floor(s / 3600);
    const mins = Math.floor((s % 3600) / 60);
    const rem = s % 60;
    const mm = String(mins).padStart(2, "0");
    const ss = String(rem).padStart(2, "0");
    return hrs > 0 ? `${hrs}:${mm}:${ss}` : `${mm}:${ss}`;
  }

  function updateSidebarBadges() {
    const state = window.MyTubeStorage.getState();
    if (els.historyBadge) els.historyBadge.textContent = state.history.length;
    if (els.watchLaterBadge) els.watchLaterBadge.textContent = state.watchLater.length;
    if (els.likesBadge) els.likesBadge.textContent = state.likes.length;
  }

  function goToNextVideo() {
    if (recommendations.length === 0) {
      window.MyTubeUI.showToast("No next video available");
      return;
    }
    window.location.href = `watch.html?id=${encodeURIComponent(recommendations[0].id)}`;
  }

  function handleVideoEnded() {
    if (!window.MyTubeStorage.getAutoplay() || recommendations.length === 0) return;
    const nextVideo = recommendations[0];
    let secondsLeft = 4;
    if (els.autoplayBanner) {
      els.autoplayBanner.classList.add("show", "info");
      els.autoplayBanner.innerHTML = `
        <span>Autoplaying next: <strong>${window.MyTubeUI.escapeHtml(nextVideo.title)}</strong> in <span id="autoplay-sec">${secondsLeft}</span>s</span>
        <button type="button" class="btn btn-secondary btn-sm" id="cancel-autoplay-btn" style="margin-left:10px">Cancel</button>
      `;
      document.getElementById("cancel-autoplay-btn").addEventListener("click", () => {
        clearInterval(autoplayCountdownTimer);
        els.autoplayBanner.classList.remove("show");
      });
    }

    autoplayCountdownTimer = setInterval(() => {
      secondsLeft -= 1;
      const secSpan = document.getElementById("autoplay-sec");
      if (secSpan) secSpan.textContent = String(secondsLeft);
      if (secondsLeft <= 0) {
        clearInterval(autoplayCountdownTimer);
        goToNextVideo();
      }
    }, 1000);
  }

  function setInteractiveControlsEnabled(enabled, speedSupported = true) {
    els.playPauseBtn.disabled = !enabled;
    els.progressInput.disabled = !enabled;
    els.volumeInput.disabled = !enabled;
    els.speedSelect.disabled = !enabled || !speedSupported;
    if (!enabled) {
      els.timeLabel.textContent = "Native player controls";
    }
  }

  function mountYouTubePlayer(videoId) {
    setInteractiveControlsEnabled(true, true);
    els.playerStage.innerHTML = `<div id="yt-player-mount"></div>`;

    const createPlayer = () => {
      ytPlayer = new window.YT.Player("yt-player-mount", {
        videoId,
        width: "100%",
        height: "100%",
        playerVars: {
          rel: 0,
          modestbranding: 1,
          playsinline: 1,
        },
        events: {
          onReady: (event) => {
            event.target.setVolume(Number(els.volumeInput.value));
            clearInterval(ytProgressTimer);
            ytProgressTimer = setInterval(() => {
              if (!ytPlayer || typeof ytPlayer.getCurrentTime !== "function") return;
              const dur = ytPlayer.getDuration() || 0;
              const cur = ytPlayer.getCurrentTime() || 0;
              if (dur > 0) {
                els.progressInput.value = String((cur / dur) * 100);
                els.timeLabel.textContent = `${formatSeconds(cur)} / ${formatSeconds(dur)}`;
              }
            }, 500);
          },
          onStateChange: (event) => {
            if (event.data === window.YT.PlayerState.PLAYING) {
              els.playPauseBtn.textContent = "Pause";
            } else if (event.data === window.YT.PlayerState.PAUSED) {
              els.playPauseBtn.textContent = "Play";
            } else if (event.data === window.YT.PlayerState.ENDED) {
              els.playPauseBtn.textContent = "Play";
              handleVideoEnded();
            }
          },
          onError: (event) => {
            clearInterval(ytProgressTimer);
            setInteractiveControlsEnabled(false, false);
            const watchUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`;
            const isAccessError = [100, 101, 150].includes(event.data);
            const message = isAccessError
              ? "YouTube does not allow embedding Private or embed-restricted videos. If this is your private video, open it directly on YouTube while signed in, or host it via Google Drive (Restricted) to play inside MyTube."
              : "This YouTube video could not be loaded in the embedded player.";
            els.playerStage.innerHTML = `
              <div class="player-notice">
                <h3>YouTube Playback Restricted</h3>
                <p style="color:var(--text-secondary);max-width:500px">${window.MyTubeUI.escapeHtml(message)}</p>
                <div style="display:flex;gap:10px;flex-wrap:wrap;justify-content:center">
                  <a href="${watchUrl}" target="_blank" rel="noopener noreferrer" class="btn btn-primary btn-sm">Open on YouTube</a>
                  <a href="index.html" class="btn btn-secondary btn-sm">Back to Home</a>
                </div>
              </div>
            `;
            window.MyTubeUI.showToast("YouTube video cannot be embedded (private or restricted).", "error");
          },
        },
      });
    };

    if (window.YT && window.YT.Player) {
      createPlayer();
      return;
    }

    window.onYouTubeIframeAPIReady = createPlayer;
    if (!document.querySelector('script[src="https://www.youtube.com/iframe_api"]')) {
      const tag = document.createElement("script");
      tag.src = "https://www.youtube.com/iframe_api";
      document.head.appendChild(tag);
    }
  }

  function mountHtml5Player(url) {
    setInteractiveControlsEnabled(true, true);
    els.playerStage.innerHTML = "";
    const video = document.createElement("video");
    video.src = url;
    video.controls = true;
    video.playsInline = true;
    video.preload = "metadata";
    video.volume = Number(els.volumeInput.value) / 100;
    els.playerStage.appendChild(video);
    htmlVideoEl = video;

    video.addEventListener("loadedmetadata", () => {
      els.timeLabel.textContent = `00:00 / ${formatSeconds(video.duration)}`;
    });
    video.addEventListener("timeupdate", () => {
      if (video.duration > 0) {
        els.progressInput.value = String((video.currentTime / video.duration) * 100);
        els.timeLabel.textContent = `${formatSeconds(video.currentTime)} / ${formatSeconds(video.duration)}`;
      }
    });
    video.addEventListener("play", () => {
      els.playPauseBtn.textContent = "Pause";
    });
    video.addEventListener("pause", () => {
      els.playPauseBtn.textContent = "Play";
    });
    video.addEventListener("ended", handleVideoEnded);
    video.addEventListener("error", () => {
      window.MyTubeUI.showToast("Direct video stream failed to load.", "error");
    });
  }

  function mountIframePlayer(embedUrl, title, platform) {
    setInteractiveControlsEnabled(false, false);
    const iframe = document.createElement("iframe");
    iframe.src = embedUrl;
    iframe.title = title;
    iframe.allow = "autoplay; fullscreen; picture-in-picture; encrypted-media";
    iframe.allowFullscreen = true;
    els.playerStage.innerHTML = "";
    els.playerStage.appendChild(iframe);

    if (platform === "gdrive" && els.driveNotice) {
      els.driveNotice.style.display = "flex";
      if (els.driveOpenLink) els.driveOpenLink.href = currentVideo.url;
    }
  }

  function mountUnsupported(reason) {
    setInteractiveControlsEnabled(false, false);
    els.playerStage.innerHTML = `
      <div class="player-notice">
        <h3>Unsupported or Restricted Video Source</h3>
        <p style="color:var(--text-secondary);max-width:460px">${window.MyTubeUI.escapeHtml(reason)}</p>
        <a href="index.html" class="btn btn-secondary btn-sm">Back to Home</a>
      </div>
    `;
  }

  function mountPlayer(video) {
    const parsed = window.MyTubeUrlParser.parseVideoUrl(video.url);
    if (!parsed.valid) {
      mountUnsupported(parsed.reason);
      return;
    }

    if (parsed.platform === "youtube") {
      mountYouTubePlayer(parsed.sourceId);
    } else if (parsed.platform === "mp4") {
      mountHtml5Player(video.url);
    } else if (parsed.platform === "vimeo" || parsed.platform === "gdrive") {
      mountIframePlayer(parsed.embedUrl, video.title, parsed.platform);
    } else {
      mountUnsupported("This video source format is not supported.");
    }
  }

  function bindPlayerControls() {
    els.playPauseBtn.addEventListener("click", () => {
      if (htmlVideoEl) {
        if (htmlVideoEl.paused) htmlVideoEl.play();
        else htmlVideoEl.pause();
      } else if (ytPlayer && typeof ytPlayer.getPlayerState === "function") {
        const state = ytPlayer.getPlayerState();
        if (state === window.YT.PlayerState.PLAYING) ytPlayer.pauseVideo();
        else ytPlayer.playVideo();
      }
    });

    els.progressInput.addEventListener("input", () => {
      const pct = Number(els.progressInput.value) / 100;
      if (htmlVideoEl && htmlVideoEl.duration) {
        htmlVideoEl.currentTime = pct * htmlVideoEl.duration;
      } else if (ytPlayer && typeof ytPlayer.getDuration === "function") {
        const dur = ytPlayer.getDuration();
        if (dur) ytPlayer.seekTo(pct * dur, true);
      }
    });

    els.volumeInput.addEventListener("input", () => {
      const vol = Number(els.volumeInput.value);
      if (htmlVideoEl) htmlVideoEl.volume = vol / 100;
      if (ytPlayer && typeof ytPlayer.setVolume === "function") ytPlayer.setVolume(vol);
    });

    els.speedSelect.addEventListener("change", () => {
      const rate = Number(els.speedSelect.value);
      if (htmlVideoEl) htmlVideoEl.playbackRate = rate;
      if (ytPlayer && typeof ytPlayer.setPlaybackRate === "function") ytPlayer.setPlaybackRate(rate);
    });

    els.fullscreenBtn.addEventListener("click", () => {
      if (document.fullscreenElement) {
        document.exitFullscreen();
      } else if (els.playerStage.requestFullscreen) {
        els.playerStage.requestFullscreen();
      }
    });

    els.nextBtn.addEventListener("click", goToNextVideo);

    els.autoplayToggle.checked = window.MyTubeStorage.getAutoplay();
    els.autoplayToggle.addEventListener("change", () => {
      window.MyTubeStorage.setAutoplay(els.autoplayToggle.checked);
      window.MyTubeUI.showToast(`Autoplay ${els.autoplayToggle.checked ? "enabled" : "disabled"}`);
    });
  }

  function renderMetadata(video) {
    document.title = `${video.title} – MyTube`;
    els.videoTitle.textContent = video.title;
    const catName = categoryMap[video.category] || video.category || "Uncategorized";
    const dateLabel = window.MyTubeData.formatDate(video.created_at);

    els.videoMeta.innerHTML = `
      <a href="index.html?category=${encodeURIComponent(video.category || "all")}" class="category-tag-pill">${window.MyTubeUI.escapeHtml(catName)}</a>
      <span class="category-tag-pill">${window.MyTubeUI.escapeHtml((video.platform || "").toUpperCase())}</span>
      ${dateLabel ? `<span style="color:var(--text-secondary);font-size:0.84rem">Added ${window.MyTubeUI.escapeHtml(dateLabel)}</span>` : ""}
    `;

    els.videoDescription.textContent = video.description || "No description provided.";
    els.videoTags.innerHTML = (video.tags || [])
      .map(
        (tag) =>
          `<a href="index.html?q=${encodeURIComponent(tag)}" class="tag-chip">#${window.MyTubeUI.escapeHtml(tag)}</a>`
      )
      .join("");

    const syncUserActionButtons = () => {
      const liked = window.MyTubeStorage.isLiked(video.id);
      const saved = window.MyTubeStorage.isWatchLater(video.id);
      els.likeBtn.textContent = liked ? "♥ Liked" : "♡ Like";
      els.likeBtn.classList.toggle("btn-primary", liked);
      els.likeBtn.classList.toggle("btn-secondary", !liked);

      els.watchLaterBtn.textContent = saved ? "✓ Watch Later" : "+ Watch Later";
      els.watchLaterBtn.classList.toggle("btn-primary", saved);
      els.watchLaterBtn.classList.toggle("btn-secondary", !saved);
    };

    els.likeBtn.addEventListener("click", () => {
      const liked = window.MyTubeStorage.toggleLike(video.id);
      syncUserActionButtons();
      window.MyTubeUI.showToast(liked ? "Added to Liked Videos" : "Removed from Liked Videos");
    });

    els.watchLaterBtn.addEventListener("click", () => {
      const saved = window.MyTubeStorage.toggleWatchLater(video.id);
      syncUserActionButtons();
      window.MyTubeUI.showToast(saved ? "Saved to Watch Later" : "Removed from Watch Later");
    });

    syncUserActionButtons();
  }

  function renderRecommendations() {
    recommendations = window.MyTubeRecommendations.getRecommendations({
      videos: allVideos,
      currentVideoId: currentVideo.id,
      limit: 10,
    });

    if (recommendations.length === 0) {
      els.recList.innerHTML = `<div class="empty-state"><h3>No other videos yet</h3><p>Add more videos from the Admin Dashboard.</p></div>`;
      els.nextBtn.disabled = true;
      return;
    }

    els.recList.innerHTML = recommendations
      .map((video) => {
        const thumb = window.MyTubeUrlParser.getThumbnailUrl(video);
        const catName = categoryMap[video.category] || video.category || "Video";
        return `
          <a href="watch.html?id=${encodeURIComponent(video.id)}" class="rec-card">
            <div class="rec-thumb">
              ${
                thumb
                  ? `<img src="${window.MyTubeUI.escapeHtml(thumb)}" alt="${window.MyTubeUI.escapeHtml(video.title)}" loading="lazy" />`
                  : `<div class="thumb-fallback" style="font-size:0.72rem">${window.MyTubeUI.escapeHtml((video.platform || "VIDEO").toUpperCase())}</div>`
              }
              ${video.duration ? `<span class="duration-badge">${window.MyTubeUI.escapeHtml(video.duration)}</span>` : ""}
            </div>
            <div class="rec-info">
              <h4>${window.MyTubeUI.escapeHtml(video.title)}</h4>
              <div class="rec-meta">${window.MyTubeUI.escapeHtml(catName)} • ${window.MyTubeUI.escapeHtml((video.platform || "").toUpperCase())}</div>
            </div>
          </a>
        `;
      })
      .join("");
  }

  async function loadAndRenderWatch(videoId) {
    const [videos, categories] = await Promise.all([
      window.MyTubeData.loadVideos(true),
      window.MyTubeData.loadCategories(true),
    ]);
    allVideos = videos;
    categoryMap = Object.fromEntries(categories.map((c) => [c.id, c.name]));

    const watchLayout = document.querySelector(".watch-layout");
    if (watchLayout && watchLayout.style.display === "none") {
      watchLayout.style.display = "";
      const gateWrap = document.getElementById("watch-auth-gate");
      if (gateWrap) gateWrap.remove();
    }
    window.MyTubeUI.syncNavbarAuth(true, () => showWatchGate(videoId));

    currentVideo = allVideos.find((v) => v.id === videoId) || allVideos[0] || null;
    if (!currentVideo) {
      mountUnsupported("Video not found in library.");
      els.videoTitle.textContent = "Video Not Found";
      return;
    }

    window.MyTubeStorage.addToHistory(currentVideo.id);
    updateSidebarBadges();

    renderMetadata(currentVideo);
    renderRecommendations();
    bindPlayerControls();
    mountPlayer(currentVideo);
  }

  function showWatchGate(videoId, errorMessage = "") {
    window.MyTubeUI.syncNavbarAuth(false);
    const watchLayout = document.querySelector(".watch-layout");
    if (watchLayout) watchLayout.style.display = "none";

    let gateWrap = document.getElementById("watch-auth-gate");
    if (!gateWrap) {
      gateWrap = document.createElement("div");
      gateWrap.id = "watch-auth-gate";
      document.querySelector(".main-content").prepend(gateWrap);
    }
    window.MyTubeUI.renderLoginGate(gateWrap, {
      errorMessage,
      onAuthenticated: () => loadAndRenderWatch(videoId),
    });
  }

  async function init() {
    window.MyTubeUI.initSidebarToggle();
    window.MyTubeUI.initSearchBar();
    updateSidebarBadges();
    window.addEventListener("mytube:state-changed", updateSidebarBadges);

    const params = new URLSearchParams(window.location.search);
    const videoId = params.get("id");

    try {
      await loadAndRenderWatch(videoId);
    } catch (err) {
      if (err.code === "AUTH_REQUIRED") {
        showWatchGate(videoId);
      } else {
        mountUnsupported(`Unable to load video metadata: ${err.message}`);
      }
    }
  }

  document.addEventListener("DOMContentLoaded", init);
})();
