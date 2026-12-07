/** @param {Element | null} stats */
export function initializeHomeSiteStats(stats) {
  const learners = stats?.querySelector("[data-learner-count]");
  const views = stats?.querySelector("[data-article-views]");
  const status = stats?.querySelector("[data-stats-status]");
  if (!learners || !views || !status) return;

  const format = new Intl.NumberFormat("zh-CN");
  let hasData = false;
  let updating = false;

  async function refresh() {
    if (document.hidden || updating) return;
    updating = true;
    const request = new AbortController();
    const timeout = window.setTimeout(() => request.abort(), 8000);
    try {
      const response = await fetch("/api/v1/site-stats", {
        credentials: "omit",
        cache: "no-store",
        signal: request.signal,
      });
      if (!response.ok) throw new Error("Site stats request failed");
      const { learnerCount, articleViews } = await response.json();
      if (![learnerCount, articleViews].every(value => Number.isSafeInteger(value) && value >= 0)) {
        throw new Error("Invalid site stats");
      }

      learners.textContent = format.format(learnerCount);
      views.textContent = format.format(articleViews);
      if (status.textContent !== "每 30 秒更新") status.textContent = "每 30 秒更新";
      status.removeAttribute("data-visible");
      hasData = true;
    } catch {
      status.textContent = hasData ? "统计更新暂缓" : "暂无法获取统计";
      status.setAttribute("data-visible", "");
    } finally {
      window.clearTimeout(timeout);
      updating = false;
    }
  }

  void refresh();
  window.setInterval(refresh, 30_000);
  document.addEventListener("visibilitychange", refresh);
  window.addEventListener("online", refresh);
}
