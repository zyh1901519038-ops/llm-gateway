import React, { useState } from "react";
import type { TimeSeriesBucket } from "../types";
import { formatHourLabel, formatUsd } from "../utils/format";

interface TimeSeriesChartProps {
  buckets: TimeSeriesBucket[];
  p50LatencyMs: number | null;
  p95LatencyMs: number | null;
}

export const TimeSeriesChart: React.FC<TimeSeriesChartProps> = ({
  buckets,
  p50LatencyMs,
  p95LatencyMs,
}) => {
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);

  const width = 1080;
  const height = 180;
  const padLeft = 36;
  const padRight = 16;
  const padTop = 14;
  const padBottom = 26;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const maxReq = Math.max(
    4,
    ...buckets.map((b) => b.requests)
  );
  const count = Math.max(1, buckets.length);
  const slotW = plotW / count;
  const barW = Math.max(6, Math.min(24, slotW * 0.56));

  const yTicks = [0, Math.round(maxReq / 2), maxReq];

  const successLinePoints = buckets
    .map((b, i) => {
      const x = padLeft + i * slotW + slotW / 2;
      const y = padTop + plotH - (b.successes / maxReq) * plotH;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");

  const activeBucket =
    hoveredIndex !== null && buckets[hoveredIndex]
      ? buckets[hoveredIndex]
      : null;

  return (
    <div className="rounded-lg border border-[#E2E8F0] bg-white p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-[#0F172A]">
            Traffic Volume &amp; Cache Absorption (24h Buckets)
          </h3>
          <p className="text-xs text-[#64748B]">
            Hourly requests, successful completions, and cache hits across all
            routes
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-4 text-xs text-[#475569]">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-[#CBD5E1]" />
            Total Req
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-[#4F46E5]" />
            Cache Hits
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-0.5 w-3 bg-[#10B981]" />
            Successes
          </span>
          <span className="border-l border-[#E2E8F0] pl-3 font-mono tabular-nums text-[#0F172A]">
            P50{" "}
            {p50LatencyMs !== null ? `${Math.round(p50LatencyMs)}ms` : "—"} ·
            P95 {p95LatencyMs !== null ? `${Math.round(p95LatencyMs)}ms` : "—"}
          </span>
        </div>
      </div>

      <div className="relative w-full overflow-x-auto">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="h-[180px] w-full min-w-[520px] select-none"
          role="img"
          aria-label="Hourly request volume and cache hits chart"
        >
          {/* Horizontal grid lines */}
          {yTicks.map((tick) => {
            const y = padTop + plotH - (tick / maxReq) * plotH;
            return (
              <g key={tick}>
                <line
                  x1={padLeft}
                  y1={y}
                  x2={width - padRight}
                  y2={y}
                  stroke="#F1F5F9"
                  strokeWidth={1}
                />
                <text
                  x={padLeft - 6}
                  y={y + 3}
                  textAnchor="end"
                  className="fill-[#64748B] font-mono text-[10px]"
                >
                  {tick}
                </text>
              </g>
            );
          })}

          {/* Bars */}
          {buckets.map((bucket, idx) => {
            const xCenter = padLeft + idx * slotW + slotW / 2;
            const totalH = (bucket.requests / maxReq) * plotH;
            const cacheH = (bucket.cache_hits / maxReq) * plotH;
            const isHovered = hoveredIndex === idx;

            return (
              <g
                key={bucket.timestamp}
                onMouseEnter={() => setHoveredIndex(idx)}
                onMouseLeave={() => setHoveredIndex(null)}
                className="cursor-pointer"
              >
                <rect
                  x={padLeft + idx * slotW}
                  y={padTop}
                  width={slotW}
                  height={plotH}
                  fill={isHovered ? "#F8FAFC" : "transparent"}
                />
                <rect
                  x={xCenter - barW / 2}
                  y={padTop + plotH - totalH}
                  width={barW}
                  height={Math.max(0, totalH)}
                  rx={2}
                  fill={isHovered ? "#94A3B8" : "#CBD5E1"}
                />
                <rect
                  x={xCenter - barW / 2}
                  y={padTop + plotH - cacheH}
                  width={barW}
                  height={Math.max(0, cacheH)}
                  rx={2}
                  fill="#4F46E5"
                />
                {idx % 4 === 0 && (
                  <text
                    x={xCenter}
                    y={height - 8}
                    textAnchor="middle"
                    className="fill-[#64748B] font-mono text-[10px]"
                  >
                    {formatHourLabel(bucket.timestamp)}
                  </text>
                )}
              </g>
            );
          })}

          {/* Successes polyline */}
          {buckets.length > 1 && (
            <polyline
              fill="none"
              stroke="#10B981"
              strokeWidth={1.75}
              strokeLinejoin="round"
              strokeLinecap="round"
              points={successLinePoints}
              className="pointer-events-none"
            />
          )}
        </svg>
      </div>

      {/* Footer readout for hovered bucket */}
      <div className="mt-2 flex h-5 items-center justify-between text-xs text-[#64748B]">
        {activeBucket ? (
          <div className="flex flex-wrap items-center gap-4 font-mono tabular-nums text-[#0F172A]">
            <span className="text-[#64748B]">
              {formatHourLabel(activeBucket.timestamp)} UTC/Local
            </span>
            <span>Req: {activeBucket.requests}</span>
            <span>OK: {activeBucket.successes}</span>
            <span className="text-[#4F46E5]">
              Cache: {activeBucket.cache_hits}
            </span>
            <span>Cost: {formatUsd(activeBucket.cost_usd)}</span>
          </div>
        ) : (
          <span>Hover any hourly bucket to inspect volume and spend.</span>
        )}
      </div>
    </div>
  );
};
