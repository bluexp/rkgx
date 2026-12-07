import { useEffect, useRef, useState } from "preact/hooks";
import type { MemberActivityStats, MemberActivityTrend } from "@/lib/member-activity";
import AdminMemberActivityTrend, { activityMetrics, formatShare } from "./AdminMemberActivityTrend";
import Icon from "./Icon";
import "@/styles/admin-member-activity.css";

const countFormat = new Intl.NumberFormat("zh-CN");
const snapshotFormat = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai",
  dateStyle: "short",
  timeStyle: "medium",
  hourCycle: "h23",
});

export default function AdminMemberActivity() {
  const [data, setData] = useState<MemberActivityStats | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [refresh, setRefresh] = useState(0);
  const trendDialog = useRef<HTMLDialogElement>(null);
  const [trendOpen, setTrendOpen] = useState(false);
  const [trend, setTrend] = useState<MemberActivityTrend | null>(null);
  const [trendError, setTrendError] = useState("");
  const repeatLearners = data ? data.learningDays.two + data.learningDays.threeOrMore : 0;

  useEffect(() => {
    const controller = new AbortController();

    async function load() {
      setLoading(true);
      setError("");
      try {
        const response = await fetch("/api/v1/admin/analytics/member-activity", {
          cache: "no-store",
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        if (response.status === 401 || response.status === 403) {
          setData(null);
          setError("管理员会话已失效，请重新登录后查看。");
          return;
        }
        if (!response.ok) throw new Error("Member activity request failed");
        const snapshot: MemberActivityStats = await response.json();
        if (!controller.signal.aborted) setData(snapshot);
      } catch {
        if (!controller.signal.aborted) setError("暂时无法更新会员活跃数据，请重试。");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }

    void load();
    return () => controller.abort();
  }, [refresh]);

  useEffect(() => {
    if (!trendOpen) return;
    const controller = new AbortController();

    async function loadTrend() {
      try {
        const response = await fetch("/api/v1/admin/analytics/member-activity/trend", {
          cache: "no-store", signal: controller.signal,
        });
        if (!response.ok) throw new Error("Member activity trend request failed");
        const result: MemberActivityTrend = await response.json();
        if (!controller.signal.aborted) setTrend(result);
      } catch {
        if (!controller.signal.aborted) setTrendError("暂时无法读取学伴活跃趋势，请关闭后重试。");
      }
    }

    void loadTrend();
    return () => controller.abort();
  }, [trendOpen]);

  function openTrend() {
    setTrend(null);
    setTrendError("");
    setTrendOpen(true);
    trendDialog.current?.showModal();
  }

  return (
    <section id="admin-analytics-panel" role="tabpanel" aria-labelledby="admin-analytics-tab" class="admin-member-activity">
      <header class="admin-member-activity__header">
        <div>
          <h2>学伴活跃分析</h2>
          <p role="status">
            {data && <>统计时点 <time dateTime={data.asOf}>{snapshotFormat.format(new Date(data.asOf))}</time>（北京时间）</>}
            {data && loading && " · 正在更新"}
            {!data && loading && "正在统计会员活跃数据…"}
          </p>
        </div>
        <button
          type="button"
          class="btn btn-secondary btn-sm"
          onClick={() => setRefresh((version) => version + 1)}
          disabled={loading}
        >
          刷新数据
        </button>
      </header>
      {error && <p class="admin-member-activity__error" role="alert">{error}</p>}
      {data && (
        <div class="admin-member-activity__body" aria-busy={loading}>
          <dl class="admin-member-activity__metrics">
            <div>
              <dt>注册学伴</dt>
              <dd>{countFormat.format(data.registered)}<small>人</small></dd>
            </div>
            {activityMetrics.map(({ key, label }) => (
              <div key={key} class="admin-member-activity__metric">
                <dt>
                  <button
                    type="button"
                    class="admin-member-activity__trend-trigger"
                    aria-label={`${label}，查看近 30 日趋势`}
                    aria-haspopup="dialog"
                    aria-controls="admin-member-activity-trend"
                    onClick={openTrend}
                  >
                    <span>{label}</span><Icon name="chevron-right" size={14} />
                  </button>
                </dt>
                <dd>{countFormat.format(data[key])}<small>人 · {formatShare(data[key], data.registered)}</small></dd>
              </div>
            ))}
          </dl>

          <section class="admin-member-activity__section">
            <h3>近 7 天学习天数</h3>
            <p class="admin-member-activity__note">
              两天及以上有学习记录 {countFormat.format(repeatLearners)} 人，占注册学伴 {formatShare(repeatLearners, data.registered)}。
            </p>
            <ul class="admin-member-activity__distribution">
              {([
                ["0 天", data.learningDays.none],
                ["1 天", data.learningDays.one],
                ["2 天", data.learningDays.two],
                ["3 天及以上", data.learningDays.threeOrMore],
              ] as const).map(([label, count]) => (
                <li key={label}>
                  <span>{label}</span>
                  <span class="admin-member-activity__track" aria-hidden="true">
                    <span style={{ width: `${data.registered === 0 ? 0 : 100 * count / data.registered}%` }} />
                  </span>
                  <span class="admin-member-activity__count">{countFormat.format(count)} 人</span>
                  <span class="admin-member-activity__share">{formatShare(count, data.registered)}</span>
                </li>
              ))}
            </ul>
          </section>

          <div class="admin-member-activity__details">
            <section class="admin-member-activity__section">
              <h3>近 24 小时活动构成</h3>
              <dl class="admin-member-activity__rows">
                <div>
                  <dt>新注册且已学习</dt>
                  <dd>{countFormat.format(data.newlyRegisteredActive24h)} 人</dd>
                </div>
                <div>
                  <dt>此前注册且有学习记录</dt>
                  <dd>{countFormat.format(data.active24h - data.newlyRegisteredActive24h)} 人</dd>
                </div>
                <div>
                  <dt>仅有登录、签到等站内活动</dt>
                  <dd>{countFormat.format(data.otherActivity24h)} 人</dd>
                </div>
              </dl>
              <p class="admin-member-activity__note">
                学习活跃学伴中的新注册占比 {formatShare(data.newlyRegisteredActive24h, data.active24h)}。
              </p>
            </section>

            <section class="admin-member-activity__section">
              <h3>学习次日回访</h3>
              <div class="admin-member-activity__retention">
                {formatShare(data.nextDay.returned, data.nextDay.registeredDayActive)}
              </div>
              <p class="admin-member-activity__note">
                注册当天有学习记录的 {countFormat.format(data.nextDay.registeredDayActive)} 人中，
                {countFormat.format(data.nextDay.returned)} 人次日再学习。
                统计最近 30 个已完整度过注册次日的注册日期。
              </p>
            </section>
          </div>

          <details class="admin-member-activity__definitions">
            <summary>统计口径</summary>
            <ul>
              <li>网页和小程序按同一个学伴账号去重，统计当前注册学伴。时间以北京时间为准，近 24 小时和近 7 天均为滚动窗口。</li>
              <li>学习活跃包括打开学习文章、题目或案例、查看解析、答题、标记已读、收藏和保存有效草稿。学习天数按自然日去重。</li>
              <li>主动学习包括独立提交答案、标记文章已读或保存有效草稿。</li>
              <li>次日回访使用文章浏览、答题与解析、标记已读、收藏和有效草稿记录。仅依赖受限内容打开流水的行为不计入次日回访。</li>
            </ul>
          </details>
        </div>
      )}
      <dialog
        id="admin-member-activity-trend"
        class="admin-member-activity__trend-dialog"
        ref={trendDialog}
        aria-labelledby="admin-member-activity-trend-title"
        onClose={() => setTrendOpen(false)}
        data-dialog-drag
      >
        <header class="admin-member-activity__trend-header" data-dialog-drag-handle>
          <h3 id="admin-member-activity-trend-title">近 30 日学习活跃趋势</h3>
          <form method="dialog">
            <button type="submit" class="icon-btn" aria-label="关闭趋势图"><Icon name="x" size={18} /></button>
          </form>
        </header>
        <div class="admin-member-activity__trend-body">
          {trendError && <p class="admin-member-activity__error" role="alert">{trendError}</p>}
          {trendOpen && !trend && !trendError && <p class="admin-member-activity__note" role="status">正在读取趋势数据…</p>}
          {trend && <AdminMemberActivityTrend trend={trend} />}
        </div>
      </dialog>
    </section>
  );
}
