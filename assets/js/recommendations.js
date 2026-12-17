/**
 * MyTube Modular Recommendation Engine
 * Implements: Score = 5C + 3T + 2H + R
 *   C = Category match (0 or 1)
 *   T = Number of matching tags
 *   H = User interest score (watch history, likes, watch later)
 *   R = Recency score (0..1 decay based on created_at)
 */
window.MyTubeRecommendations = (function () {
  function computeRecencyScore(createdAt) {
    if (!createdAt) return 0.1;
    const timestamp = Date.parse(createdAt);
    if (Number.isNaN(timestamp)) return 0.1;
    const ageDays = Math.max(0, (Date.now() - timestamp) / (1000 * 60 * 60 * 24));
    return Number((1 / (1 + ageDays / 30)).toFixed(4));
  }

  function buildUserInterestProfile(allVideos, userState) {
    const categoryWeights = {};
    const tagWeights = {};
    const videoById = new Map(allVideos.map((v) => [v.id, v]));

    (userState.history || []).forEach((entry, index) => {
      const video = videoById.get(entry.id);
      if (!video) return;
      const recencyDecay = Math.max(0.25, 1 - index * 0.08);
      const weight = Math.min(2.5, (entry.count || 1) * 0.5) * recencyDecay;
      categoryWeights[video.category] = (categoryWeights[video.category] || 0) + weight;
      (video.tags || []).forEach((tag) => {
        const key = tag.toLowerCase();
        tagWeights[key] = (tagWeights[key] || 0) + weight;
      });
    });

    (userState.likes || []).forEach((id) => {
      const video = videoById.get(id);
      if (!video) return;
      categoryWeights[video.category] = (categoryWeights[video.category] || 0) + 1.2;
      (video.tags || []).forEach((tag) => {
        const key = tag.toLowerCase();
        tagWeights[key] = (tagWeights[key] || 0) + 1.0;
      });
    });

    (userState.watchLater || []).forEach((id) => {
      const video = videoById.get(id);
      if (!video) return;
      categoryWeights[video.category] = (categoryWeights[video.category] || 0) + 0.6;
    });

    const maxCat = Math.max(1, ...Object.values(categoryWeights));
    const maxTag = Math.max(1, ...Object.values(tagWeights));
    return { categoryWeights, tagWeights, maxCat, maxTag };
  }

  function computeUserInterestScore(video, profile, recentSet) {
    const catNorm = (profile.categoryWeights[video.category] || 0) / profile.maxCat;
    const tagSum = (video.tags || []).reduce(
      (acc, tag) => acc + (profile.tagWeights[tag.toLowerCase()] || 0) / profile.maxTag,
      0
    );
    const tagNorm = Math.min(1, tagSum / Math.max(1, (video.tags || []).length));
    let interest = catNorm * 0.65 + tagNorm * 0.35;

    // Avoid excessive repetition of the very last 2 watched videos
    if (recentSet.has(video.id)) {
      interest = Math.max(0, interest - 0.5);
    }
    return Number(interest.toFixed(4));
  }

  function scoreCandidate(candidate, currentVideo, profile, recentSet) {
    const candidateTags = new Set((candidate.tags || []).map((t) => t.toLowerCase()));
    let C = 0;
    let T = 0;

    if (currentVideo) {
      C = candidate.category === currentVideo.category ? 1 : 0;
      const currentTags = new Set((currentVideo.tags || []).map((t) => t.toLowerCase()));
      currentTags.forEach((tag) => {
        if (candidateTags.has(tag)) T += 1;
      });
    } else {
      // Home feed mode: category match against top user-interested category
      const topCategory = Object.entries(profile.categoryWeights).sort((a, b) => b[1] - a[1])[0]?.[0];
      if (topCategory && candidate.category === topCategory) {
        C = 1;
      }
      candidateTags.forEach((tag) => {
        if ((profile.tagWeights[tag] || 0) > 0) T += 1;
      });
    }

    const H = computeUserInterestScore(candidate, profile, recentSet);
    const R = computeRecencyScore(candidate.created_at);
    const total = 5 * C + 3 * T + 2 * H + R;

    return {
      video: candidate,
      score: Number(total.toFixed(4)),
      breakdown: { C, T, H, R },
    };
  }

  function getRecommendations({ videos, currentVideoId = null, userState = null, limit = 8 }) {
    const state = userState || (window.MyTubeStorage ? window.MyTubeStorage.getState() : {});
    const currentVideo = currentVideoId ? videos.find((v) => v.id === currentVideoId) : null;
    const candidates = videos.filter((v) => v.id !== currentVideoId);

    if (candidates.length === 0) return [];

    const profile = buildUserInterestProfile(videos, state);
    const recentIds = new Set((state.history || []).slice(0, 2).map((h) => h.id));

    const scored = candidates.map((candidate) =>
      scoreCandidate(candidate, currentVideo, profile, recentIds)
    );

    scored.sort((a, b) => b.score - a.score);

    // Diversity pass: prevent >3 consecutive videos from the exact same category when alternatives exist
    const selected = [];
    const overflow = [];
    let lastCat = null;
    let streak = 0;

    for (const item of scored) {
      if (item.video.category === lastCat && streak >= 3) {
        overflow.push(item);
      } else {
        selected.push(item);
        streak = item.video.category === lastCat ? streak + 1 : 1;
        lastCat = item.video.category;
      }
    }

    return [...selected, ...overflow].slice(0, limit).map((item) => item.video);
  }

  return {
    computeRecencyScore,
    getRecommendations,
  };
})();
