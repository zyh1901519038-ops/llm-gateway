import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { OverviewView } from "../views/OverviewView";
import { mockOverview } from "./fixtures";

describe("OverviewView", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("renders all 6 KPI cards with formatted metrics", () => {
    render(
      <OverviewView overview={mockOverview} loading={false} onRefresh={vi.fn()} />
    );

    expect(screen.getByText("总请求量与成功率")).toBeInTheDocument();
    expect(screen.getByText("60")).toBeInTheDocument();
    expect(screen.getByText(/成功率 90\.0%/)).toBeInTheDocument();

    expect(screen.getByText("响应延迟（P50 / P95 / TTFT）")).toBeInTheDocument();
    expect(screen.getByText("122 ms / 252 ms")).toBeInTheDocument();

    expect(screen.getByText("缓存命中率（精确 + 语义）")).toBeInTheDocument();
    expect(screen.getByText("30.0%")).toBeInTheDocument();

    expect(screen.getByText("故障转移恢复次数")).toBeInTheDocument();
    expect(screen.getByText("12 / 12")).toBeInTheDocument();

    expect(screen.getByText("累计成本与缓存节省")).toBeInTheDocument();
    expect(screen.getByText("$0.0412")).toBeInTheDocument();

    expect(screen.getByText("限流 / 预算拦截次数")).toBeInTheDocument();
    expect(screen.getAllByText("6").length).toBeGreaterThanOrEqual(1);
  });

  it("renders native SVG time-series chart", () => {
    render(
      <OverviewView overview={mockOverview} loading={false} onRefresh={vi.fn()} />
    );

    const chart = screen.getByRole("img", {
      name: /每小时请求量与缓存命中趋势图/,
    });
    expect(chart).toBeInTheDocument();
    expect(chart.tagName.toLowerCase()).toBe("svg");
  });

  it("renders upstream providers table with circuit state pills and chaos badge", () => {
    render(
      <OverviewView overview={mockOverview} loading={false} onRefresh={vi.fn()} />
    );

    expect(screen.getByText("primary-gpt4o")).toBeInTheDocument();
    expect(screen.getByText("backup-deepseek")).toBeInTheDocument();
    expect(screen.getByText("fast-mini")).toBeInTheDocument();

    expect(screen.getByText("正常闭合")).toBeInTheDocument();
    expect(screen.getByText("熔断打开")).toBeInTheDocument();
    expect(screen.getByText("半开探测")).toBeInTheDocument();
    expect(screen.getByText("HTTP 502")).toBeInTheDocument();
  });

  it("triggers chaos injection and circuit reset actions", async () => {
    const user = userEvent.setup();
    const onRefresh = vi.fn();
    const fetchMock = vi.fn().mockImplementation(() =>
      Promise.resolve(
        new Response(JSON.stringify(mockOverview.providers[0]), { status: 200 })
      )
    );
    vi.stubGlobal("fetch", fetchMock);

    render(
      <OverviewView
        overview={mockOverview}
        loading={false}
        onRefresh={onRefresh}
      />
    );

    const injectButtons = screen.getAllByRole("button", { name: /注入 502/ });
    await user.click(injectButtons[0]);

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/providers/primary-gpt4o/chaos",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({ force_status: 502, enabled: true }),
        })
      );
    });

    const resetButtons = screen.getAllByRole("button", {
      name: /重置熔断/,
    });
    await user.click(resetButtons[1]);

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/providers/backup-deepseek/reset-circuit",
        expect.objectContaining({ method: "POST" })
      );
    });
    expect(onRefresh).toHaveBeenCalledTimes(2);
  });
});
