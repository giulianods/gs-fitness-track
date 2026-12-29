import React, { useEffect, useMemo, useRef, useState } from "react";
import * as echarts from "echarts/core";
import {
  LineChart,
  BarChart,
  CustomChart,
  type CustomSeriesOption,
} from "echarts/charts";
import { GridComponent } from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";
import { Maximize2, Settings2, X, LineChart as Empty } from "lucide-react";
import {
  colors,
  Data,
  fmt,
  Metric,
  periodMean,
  Prefs,
  rolling,
  statusColor,
  weeklyIntensity,
} from "./model";

echarts.use([LineChart, BarChart, CustomChart, GridComponent, CanvasRenderer]);
// Keep the daily x axis so a weekly bar lines up with the other charts in Compare.
const renderWeek: CustomSeriesOption["renderItem"] = (_, api) => {
  const [left, base] = api.coord([api.value(0), 0]);
  const [right, top] = api.coord([api.value(1), api.value(2)]);
  const size = api.size!([1, 0]);
  const dayWidth = Array.isArray(size) ? size[0] : size;
  const width = Math.min(68, (right - left + dayWidth) * 0.8);
  const height = Math.max(2, base - top);
  return {
    type: "rect",
    shape: {
      x: (left + right - width) / 2,
      y: base - height,
      width,
      height,
      r: [Math.min(width / 3, 4), Math.min(width / 3, 4), 0, 0],
    },
    style: {
      fill: colors.intensity,
      opacity: api.value(3) === 7 ? 0.92 : 0.48,
    },
  };
};
const statusName = (s: unknown) => String(s || "").replace(/ \d+$/, "");
type Props = {
  metric: Metric;
  dates: string[];
  data: Data;
  prefs: Prefs;
  save: (prefs: Prefs) => void;
  wide?: boolean;
  selected?: string;
  onSelect?: (d: string) => void;
  expand?: () => void;
  remove?: () => void;
};
const label = (v: unknown, places = 0) =>
  typeof v === "number" ? v.toFixed(places) : typeof v === "string" ? v : "—";
function Plot({
  dates,
  series,
  wide,
  metric,
}: {
  dates: string[];
  series: any[];
  wide?: boolean;
  metric: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current!,
      chart = echarts.init(el, undefined, { renderer: "canvas" });
    const render = () => {
      chart.resize();
      const fontSize = el.clientWidth >= 580 ? 13 : 12;
      const count = Math.max(
        2,
        Math.min(
          13,
          Math.floor((el.clientWidth - 55) / (dates.length > 600 ? 85 : 63)),
        ),
      );
      const steps = new Set(
        Array.from({ length: count }, (_, i) =>
          Math.round((i * (dates.length - 1)) / (count - 1)),
        ),
      );
      const format: Intl.DateTimeFormatOptions =
        dates.length < 100
          ? { month: "short", day: "numeric" }
          : dates.length > 600
            ? { month: "short", year: "2-digit" }
            : { month: "short" };
      chart.setOption(
        {
          animation: false,
          textStyle: { fontFamily: "Inter Variable, sans-serif" },
          grid: {
            top: 10,
            left: wide || metric === "intensity" ? 45 : 33,
            right: 20,
            bottom: 32,
            outerBoundsMode: "none",
          },
          xAxis: {
            data: dates,
            type: "category",
            boundaryGap: true,
            axisTick: { show: false },
            axisLine: { show: false },
            axisLabel: {
              color: "#536774",
              fontSize,
              hideOverlap: true,
              margin: 12,
              interval: (i: number) => steps.has(i),
              formatter: (s: string) => fmt(s, format),
            },
          },
          yAxis: {
            type: "value",
            scale: true,
            splitNumber: 4,
            ...(metric === "intensity" ? { min: 0 } : {}),
            ...(["sleep", "high"].includes(metric)
              ? { min: 0, max: 100, interval: 25 }
              : {}),
            ...(metric === "readiness" ? { max: 100 } : {}),
            axisLabel: {
              hideOverlap: true,
              color: "#536774",
              fontSize,
              formatter: (v: number) => String(Math.round(v * 10) / 10),
            },
            splitLine: { lineStyle: { color: "#dde6ea", type: "dashed" } },
          },
          series,
        },
        true,
      );
    };
    render();
    const observer = new ResizeObserver(render);
    observer.observe(el);
    return () => {
      observer.disconnect();
      chart.dispose();
    };
  }, [dates, series, wide, metric]);
  return <div ref={ref} className="plot" />;
}
function Status({
  dates,
  data,
  wide,
}: {
  dates: string[];
  data: Data;
  wide?: boolean;
}) {
  const counts = new Map<string, number>(),
    runs: { name: string; n: number }[] = [];
  for (const d of dates) {
    const name = statusName(data[d]?.status);
    if (name) counts.set(name, (counts.get(name) || 0) + 1);
    if (runs.at(-1)?.name === name) runs.at(-1)!.n++;
    else runs.push({ name, n: 1 });
  }
  const list = [...counts].sort((a, b) => b[1] - a[1]);
  return (
    <div className="statusChart">
      {!wide && (
        <div className="statusLegend">
          {list.map(([name, n]) => (
            <span key={name}>
              <i style={{ background: statusColor(name) }} />
              {name} <b>{Math.round((n / dates.length) * 100)}%</b>
            </span>
          ))}
        </div>
      )}
      {wide && (
        <div className="statusLegend">
          {list.map(([name, n]) => (
            <span key={name}>
              <i style={{ background: statusColor(name) }} />
              {name} <b>{n}d</b>
            </span>
          ))}
        </div>
      )}
      <div className="strip">
        {runs.map((r, i) => (
          <div
            key={i}
            style={{
              flex: "0 0 " + (r.n / dates.length) * 100 + "%",
              background: r.name ? statusColor(r.name) : "#e9edf0",
            }}
          />
        ))}
      </div>
      <div className="axis">
        {[0, 0.25, 0.5, 0.75, 1].map((f) => (
          <span key={f}>
            {fmt(
              dates[Math.round(f * (dates.length - 1))],
              dates.length > 600
                ? { month: "short", year: "2-digit" }
                : dates.length > 100
                  ? { month: "short" }
                  : { month: "short", day: "numeric" },
            )}
          </span>
        ))}
      </div>
    </div>
  );
}
export function Period({
  value,
  onChange,
}: {
  value: number;
  onChange: (n: number) => void;
}) {
  const [n, setN] = useState(String(value));
  useEffect(() => setN(String(value)), [value]);
  return (
    <form
      className="period"
      onSubmit={(e) => {
        e.preventDefault();
        onChange(+n);
      }}
    >
      <div className="presets">
        {[7, 14, 30, 90].map((t) => (
          <button
            type="button"
            className={value === t ? "chosen" : ""}
            key={t}
            onClick={() => onChange(t)}
          >
            {t}d
          </button>
        ))}
      </div>
      <div className="inline">
        <input
          aria-label="Custom days"
          required
          type="number"
          min="2"
          max="365"
          value={n}
          onChange={(e) => setN(e.target.value)}
        />{" "}
        days <button className="primary">Apply</button>
      </div>
    </form>
  );
}
export function Trend({
  metric: m,
  dates,
  data,
  prefs,
  wide,
  selected,
  onSelect,
  expand,
  save,
  remove,
}: Props) {
  const Icon = m.icon,
    color = colors[m.id],
    isStatus = m.id === "status",
    isWeekly = m.id === "intensity",
    own = prefs.overrides[m.id],
    period = own || prefs.period;
  const [daily, setDaily] = useState(true),
    [avg, setAvg] = useState(true),
    [local, setLocal] = useState(""),
    [edit, setEdit] = useState(false);
  const select = onSelect || setLocal,
    active = selected ?? local;
  const latest = useMemo(
    () => dates.findLastIndex((d) => m.keys.some((k) => data[d]?.[k] != null)),
    [dates, m, data],
  );
  const idx = active ? dates.indexOf(active) : latest;
  const index = idx >= 0 ? idx : latest,
    day = dates[index];
  const values = data[day] || {};
  const weekly = useMemo(
    () => (isWeekly ? weeklyIntensity(data, dates) : null),
    [isWeekly, data, dates],
  );
  const week = weekly?.weeks.find((w) => index >= w.start && index <= w.end);
  const means = useMemo(
    () =>
      isStatus || isWeekly
        ? []
        : m.keys.map((k) => rolling(data, dates, k, period)),
    [m, data, dates, period],
  );
  const periodAverages = useMemo(
    () =>
      isStatus
        ? []
        : weekly
          ? [weekly.mean]
          : m.keys.map((key) => periodMean(data, dates, key)),
    [m, data, dates, weekly],
  );
  const series = useMemo(() => {
    if (isStatus) return [];
    if (weekly)
      return [
        {
          type: "custom",
          silent: true,
          renderItem: renderWeek,
          encode: { x: [0, 1], y: 2 },
          data: weekly.weeks
            .filter((w) => w.count)
            .map((w) => [w.start, w.end, w.total, w.count]),
        },
      ];
    const out: any[] = [];
    const add = (
      arr: any[],
      stroke: string,
      width: number,
      opacity: number,
      extra: {
        connectNulls?: boolean;
        stack?: string;
        areaStyle?: object;
        z?: number;
      } = {},
    ) => {
      const connected =
        extra.connectNulls && arr.filter((v) => v != null).length > 1;
      out.push({
        type: "line",
        silent: true,
        data: connected
          ? arr
          : arr.map((v, i) =>
              v != null && arr[i - 1] == null && arr[i + 1] == null
                ? { value: v, symbolSize: 5 }
                : v,
            ),
        showSymbol: width > 0 && !connected,
        showAllSymbol: true,
        symbol: "circle",
        symbolSize: 0,
        lineStyle: { color: stroke, width, opacity },
        itemStyle: { color: stroke },
        ...extra,
      });
    };
    if (m.band) {
      const [a, b] = m.band;
      const pair = dates.map((d) => [data[d]?.[a], data[d]?.[b]]);
      const valid = ([v, w]: any[]) =>
        typeof v === "number" && typeof w === "number";
      add(
        pair.map((p) => (valid(p) ? p[0] : null)),
        color,
        0,
        0,
        { stack: "band" },
      );
      add(
        pair.map((p) => (valid(p) ? Number(p[1]) - Number(p[0]) : null)),
        color,
        0,
        0,
        { stack: "band", areaStyle: { color, opacity: 0.09 } },
      );
    }
    const bar = {
      type: "bar",
      silent: true,
      barWidth: dates.length > 150 ? "82%" : "73%",
      barMaxWidth: 34,
    };
    if (daily && m.id === "high") {
      // Stacking on an invisible base places each bar between the daily extrema.
      const ranges = dates.map((d) => {
        const { low, high } = data[d] || {};
        if (typeof low === "number" && typeof high === "number")
          return [low, high - low];
        const single = low ?? high;
        return typeof single === "number" ? [single, 0] : [null, null];
      });
      out.push(
        {
          ...bar,
          stack: "battery",
          data: ranges.map((r) => r[0]),
          itemStyle: { color: "transparent" },
        },
        {
          ...bar,
          stack: "battery",
          data: ranges.map((r) => r[1]),
          barMinHeight: 2,
          itemStyle: {
            color: avg ? "#8cd4ed" : "#37add6",
            borderRadius: dates.length < 100 ? 3 : 0,
          },
        },
      );
    }
    m.keys.forEach((k, i) => {
      if (daily && k === "sleep") {
        out.push({
          ...bar,
          data: dates.map((d) => data[d]?.[k] ?? null),
          itemStyle: {
            color: avg ? "#a297ed" : "#806fe2",
            borderRadius: dates.length < 100 ? [3, 3, 0, 0] : 0,
          },
        });
      } else if (daily && m.id !== "high")
        add(
          dates.map((d) => data[d]?.[k] ?? null),
          colors[k],
          avg ? 1.3 : 1.9,
          avg ? 0.48 : 0.95,
          { connectNulls: k === "vo2" || k === "cycleVo2" },
        );
      if (avg)
        add(means[i], k === "sleep" ? "#392792" : colors[k], 2.6, 1, {
          z: 4,
          connectNulls: true,
        });
    });
    return out;
  }, [data, dates, m, means, avg, daily, weekly]);
  function settings(n?: number) {
    const overrides = { ...prefs.overrides };
    if (n) overrides[m.id] = n;
    else delete overrides[m.id];
    save({ ...prefs, overrides });
    setEdit(false);
  }
  const left = isStatus && !wide ? 0 : wide || isWeekly ? 45 : 33;
  const right = isStatus && !wide ? 0 : 20;
  function pick(e: React.PointerEvent<HTMLDivElement>) {
    const box = e.currentTarget.getBoundingClientRect();
    const i = Math.floor(
      ((e.clientX - box.left - left) / (box.width - left - right)) *
        dates.length,
    );
    select(dates[Math.max(0, Math.min(i, dates.length - 1))]);
  }
  const title = week
    ? label(week.count ? week.total : null)
    : m.id === "status"
      ? statusName(values.status || "—")
      : m.keys
          .map((k) => label(values[k], m.places))
          .join(m.id === "high" ? "–" : " / ");
  const has = latest >= 0;
  const cursor = (index + 0.5) / dates.length;
  const shortDate = (d: string) => fmt(d, { month: "short", day: "numeric" });
  const cursorDate = !has
    ? ""
    : week
      ? (week.start === week.end ? "" : shortDate(dates[week.start]) + " – ") +
        fmt(dates[week.end]) +
        (week.count < 7 ? " · " + week.count + "/7d" : "")
      : fmt(day);
  return (
    <article
      className={"trend" + (wide ? " wide" : "")}
      style={{ "--tone": color } as React.CSSProperties}
    >
      <div className="row">
        <div className="mtitle">
          <span className="glyph">
            <Icon size={18} />
          </span>
          {m.name}
        </div>
        <div className="inline">
          {!isStatus && !isWeekly && (
            <button
              className={"plain" + (own ? " overridden" : "")}
              title={"Moving average for " + m.name}
              aria-label={"Moving average for " + m.name}
              onClick={() => setEdit(!edit)}
            >
              <Settings2 />
            </button>
          )}
          {expand && (
            <button
              className="plain"
              aria-label={"Expand " + m.name}
              onClick={expand}
            >
              <Maximize2 />
            </button>
          )}
          {remove && (
            <button
              className="plain"
              aria-label={"Remove " + m.name}
              onClick={remove}
            >
              <X />
            </button>
          )}
        </div>
      </div>
      {edit && (
        <>
          <button
            className="curtain"
            aria-label="Close settings"
            onClick={() => setEdit(false)}
          />
          <div className="pop">
            <strong>{m.name} average</strong>
            <Period value={period} onChange={settings} />
            <button className="textbtn" onClick={() => settings()}>
              Use global setting ({prefs.period} days)
            </button>
          </div>
        </>
      )}
      {!has ? (
        <div className="noData">
          <Empty size={24} />
          <span>No readings in this period</span>
        </div>
      ) : (
        <>
          <div className="values">
            <div
              className="score"
              style={isStatus ? { color: statusColor(title) } : {}}
            >
              {isStatus ? (
                title
              ) : (
                <span className="periodMean">
                  {periodAverages
                    .map((v) => label(v, 1))
                    .join(m.id === "high" ? "–" : " / ")}
                </span>
              )}{" "}
              <small>{m.unit}</small>
            </div>
            {isStatus ? (
              <time>{cursorDate}</time>
            ) : (
              <span
                className="meanLabel"
                title={fmt(dates[0]) + " – " + fmt(dates[dates.length - 1])}
              >
                {isWeekly ? "Weekly avg" : "Period avg"}
              </span>
            )}
          </div>
          <div
            className={isStatus ? "graph" : "graph withReading"}
            role="slider"
            aria-label={"Inspect " + m.name + " by date"}
            aria-valuemin={0}
            aria-valuemax={dates.length - 1}
            aria-valuenow={index}
            aria-valuetext={
              (week ? cursorDate : day) + " " + title + " " + m.unit
            }
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
                e.preventDefault();
                select(
                  dates[
                    Math.min(
                      dates.length - 1,
                      Math.max(
                        0,
                        index +
                          (e.key === "ArrowRight" ? 1 : -1) *
                            (isWeekly ? 7 : 1),
                      ),
                    )
                  ],
                );
              }
              if (e.key === "Escape") select("");
            }}
            onPointerMove={(e) => {
              if (e.pointerType === "mouse") pick(e);
            }}
            onPointerDown={pick}
            onPointerLeave={(e) => {
              if (e.pointerType === "mouse") select("");
            }}
            onBlur={() => select("")}
          >
            {isStatus ? (
              <Status dates={dates} data={data} wide={wide} />
            ) : (
              <Plot dates={dates} series={series} wide={wide} metric={m.id} />
            )}
            {(!isStatus || (active && idx >= 0)) && (
              <div
                className={"cross" + (active && idx >= 0 ? " inspecting" : "")}
                style={{ left, right }}
              >
                <i
                  style={{
                    left: cursor * 100 + "%",
                  }}
                />
                {!isStatus && (
                  <span
                    className="reading"
                    style={{
                      left: cursor * 100 + "%",
                      transform: "translateX(-" + cursor * 100 + "%)",
                    }}
                  >
                    {cursorDate}
                    <b>
                      {title} {m.unit}
                    </b>
                  </span>
                )}
              </div>
            )}
          </div>
          {isWeekly && (
            <div className="legend">
              <span>
                <i className="weekKey" />
                Mon–Sun
              </span>
              <span>
                <i className="weekKey partial" />
                Partial week
              </span>
              <span className="band">Moderate + 2 × vigorous</span>
            </div>
          )}
          {!isStatus && !isWeekly && (
            <div className="legend">
              {m.labels && (
                <div className="labels">
                  {m.labels.map((str, i) => (
                    <span key={str}>
                      <i style={{ background: colors[m.keys[i]] }} />
                      {str}
                    </span>
                  ))}
                </div>
              )}
              <button
                aria-pressed={daily}
                onClick={() => {
                  if (daily && !avg) setAvg(true);
                  setDaily(!daily);
                }}
              >
                <i
                  className={
                    m.id === "sleep" || m.id === "high" ? "barKey" : "thin"
                  }
                />
                {m.id === "high" ? "Daily range" : "Daily"}
              </button>
              <button
                aria-pressed={avg}
                onClick={() => {
                  if (avg && !daily) setDaily(true);
                  setAvg(!avg);
                }}
              >
                <i
                  style={
                    m.id === "sleep" ? { background: "#392792" } : undefined
                  }
                />
                {period}d avg{" "}
                {avg && (
                  <b>
                    {means
                      .map((a) => label(a[index], m.places ?? 1))
                      .join(" / ")}
                  </b>
                )}
              </button>
              {m.band && (
                <span className="band">
                  {m.id === "hrv" ? "Baseline" : "Optimal"}{" "}
                  {m.band.map((k) => label(values[k])).join("–")}
                </span>
              )}
            </div>
          )}
        </>
      )}
    </article>
  );
}
