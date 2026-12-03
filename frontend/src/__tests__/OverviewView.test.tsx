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

    expect(screen.getByText("Total Requests & Success Rate")).toBeInTheDocument();
    expect(screen.getByText("60")).toBeInTheDocument();
    expect(screen.getByText(/90\.0% OK/)).toBeInTheDocument();

    expect(screen.getByText("Latency (P50 / P95 / TTFT)")).toBeInTheDocument();
    expect(screen.getByText("122 ms / 252 ms")).toBeInTheDocument();

    expect(screen.getByText("Cache Hit Rate (Exact + Semantic)")).toBeInTheDocument();
    expect(screen.getByText("30.0%")).toBeInTheDocument();

    expect(screen.getByText("Failover Recovery Count")).toBeInTheDocument();
    expect(screen.getByText("12 / 12")).toBeInTheDocument();

    expect(screen.getByText("Total Cost & Cache Savings")).toBeInTheDocument();
    expect(screen.getByText("$0.0412")).toBeInTheDocument();

    expect(screen.getByText("Rate-Limited / Budget Blocked")).toBeInTheDocument();
    expect(screen.getAllByText("6").length).toBeGreaterThanOrEqual(1);
  });

  it("renders native SVG time-series chart", () => {
    render(
      <OverviewView overview={mockOverview} loading={false} onRefresh={vi.fn()} />
    );

    const chart = screen.getByRole("img", {
      name: /hourly request volume and cache hits chart/i,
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

    expect(screen.getByText("CLOSED")).toBeInTheDocument();
    expect(screen.getByText("OPEN")).toBeInTheDocument();
    expect(screen.getByText("HALF_OPEN")).toBeInTheDocument();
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

    const injectButtons = screen.getAllByRole("button", { name: /inject 502/i });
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
      name: /reset circuit/i,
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
