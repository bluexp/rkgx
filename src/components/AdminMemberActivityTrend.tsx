import { useState } from "preact/hooks";
import type { MemberActivityDay, MemberActivityTrend } from "@/lib/member-activity";

export const activityMetrics = [
  { key: "active24h", label: "近 24 小时学习活跃" },
  { key: "active7d", label: "近 7 天学习活跃" },
  { key: "focused7d", label: "近 7 天主动学习" },
] as const;

type Metric = (typeof activityMetrics)[number]["key"];

const ticks = [100, 75, 50, 25, 0];
const percentFormat = new Intl.NumberFormat("zh-CN", { style: "percent", maximumFractionDigits: 1 });
const timeFormat = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

export function formatShare(count: number, total: number) {
  return total > 0 ? percentFormat.format(count / total) : "—";
}

function shortDate(date: string) {
  return `${Number(date.slice(5, 7))}/${Number(date.slice(8))}`;
}

function pointY(day: MemberActivityDay, key: Metric) {
  return 100 * (1 - day[key] / day.registered);
}

function linePath(days: MemberActivityDay[], key: Metric) {
  return days.map((day, index) => {
    if (!day.registered) return "";
    const command = days[index - 1]?.registered ? "L" : "M";
    return `${command}${index} ${pointY(day, key)}`;
  }).join(" ");
}

export default function AdminMemberActivityTrend({ trend }: { trend: MemberActivityTrend }) {
  const { days, asOf } = trend;
  const lastIndex = days.length - 1;
  const [index, setIndex] = useState(lastIndex);
  const day = days[index];
  const firstAvailable = days.find((item) => item.registered > 0);

  if (!day || !firstAvailable) return <p class="admin-member-activity__note">近 30 日暂无学伴数据。</p>;

  return (
    <>
      <p class="admin-member-activity__note">
        占各日注册学伴比例。历史按留存记录回算，今日更新至 {timeFormat.format(new Date(asOf))}（北京时间）。
        {firstAvailable !== days[0] && `数据从 ${shortDate(firstAvailable.date)} 起。`}
      </p>
      <div class="activity-trend-chart">
        <div class="activity-trend-chart__y" aria-hidden="true">
          {ticks.map((tick) => <span key={tick} style={{ insetBlockStart: `${100 - tick}%` }}>{tick}%</span>)}
        </div>
        <div class="activity-trend-chart__plot">
          <svg
            viewBox={`0 0 ${lastIndex} 100`}
            preserveAspectRatio="none"
            aria-hidden="true"
            onClick={(event) => {
              const { left, width } = event.currentTarget.getBoundingClientRect();
              const fraction = Math.max(0, Math.min(1, (event.clientX - left) / width));
              setIndex(Math.round(fraction * lastIndex));
            }}
          >
            {ticks.map((tick) => <line key={tick} class="activity-trend-chart__grid" x1="0" x2={lastIndex} y1={100 - tick} y2={100 - tick} />)}
            <line class="activity-trend-chart__cursor" x1={index} x2={index} y1="0" y2="100" />
            {activityMetrics.map(({ key }) => (
              <g key={key} class={`activity-trend-series activity-trend-series--${key}`}>
                <path class="activity-trend-chart__line" d={linePath(days, key)} />
                {day.registered > 0 && (
                  <line class="activity-trend-chart__mark" x1={index} x2={index + 0.001} y1={pointY(day, key)} y2={pointY(day, key)} />
                )}
              </g>
            ))}
          </svg>
          <div class="activity-trend-chart__dates" aria-hidden="true">
            {[0, 7, 14, 21, lastIndex].map((dateIndex) => (
              <span key={dateIndex} style={{ insetInlineStart: `${100 * dateIndex / lastIndex}%` }}>
                {shortDate(days[dateIndex].date)}
              </span>
            ))}
          </div>
        </div>
      </div>
      <div class="activity-trend-chart__readout">
        <label>
          查看日期
          <select value={String(index)} onChange={(event) => setIndex(Number(event.currentTarget.value))}>
            {days.map((item, dateIndex) => (
              <option key={item.date} value={dateIndex}>
                {shortDate(item.date)}{dateIndex === lastIndex ? "（今日）" : ""}
              </option>
            ))}
          </select>
        </label>
        <dl aria-live="polite" class="activity-trend-chart__legend">
          {activityMetrics.map(({ key, label }) => (
            <div key={key}>
              <dt><span class={`activity-trend-series activity-trend-series--${key}`} aria-hidden="true" />{label}</dt>
              <dd>{formatShare(day[key], day.registered)}</dd>
            </div>
          ))}
        </dl>
      </div>
    </>
  );
}
