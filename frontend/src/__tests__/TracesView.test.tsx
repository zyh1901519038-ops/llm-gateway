import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { TracesView } from "../views/TracesView";
import { mockKeys, mockProviders, mockTraces } from "./fixtures";

describe("TracesView", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("renders request traces table with badges and metrics", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          items: mockTraces,
          total: mockTraces.length,
          limit: 20,
          offset: 0,
        }),
        { status: 200 }
      )
    );
    vi.stubGlobal("fetch", fetchMock);

    render(
      <TracesView
        providers={mockProviders}
        keys={mockKeys}
        refreshToken={0}
      />
    );

    const table = screen.getByRole("table");
    await waitFor(() => {
      expect(within(table).getByText("trace-failov")).toBeInTheDocument();
    });
    expect(within(table).getByText("语义命中")).toBeInTheDocument();
    expect(within(table).getByText("未命中")).toBeInTheDocument();
    expect(within(table).getByText("+1 转移")).toBeInTheDocument();
  });

  it("applies cache status and provider filters when querying /api/traces", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn().mockImplementation(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            items: mockTraces,
            total: mockTraces.length,
            limit: 20,
            offset: 0,
          }),
          { status: 200 }
        )
      )
    );
    vi.stubGlobal("fetch", fetchMock);

    render(
      <TracesView
        providers={mockProviders}
        keys={mockKeys}
        refreshToken={0}
      />
    );

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalled();
    });

    await user.selectOptions(
      screen.getByLabelText("按缓存状态筛选"),
      "HIT-SEMANTIC"
    );

    await waitFor(() => {
      const urls = fetchMock.mock.calls.map((c) => String(c[0]));
      expect(urls.some((u) => u.includes("cache_status=HIT-SEMANTIC"))).toBe(
        true
      );
    });
  });

  it("opens trace detail drawer with routing and failover attempts timeline", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (url.includes("/api/traces/trace-failover-001")) {
        return Promise.resolve(
          new Response(JSON.stringify(mockTraces[0]), { status: 200 })
        );
      }
      return Promise.resolve(
        new Response(
          JSON.stringify({
            items: mockTraces,
            total: mockTraces.length,
            limit: 20,
            offset: 0,
          }),
          { status: 200 }
        )
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <TracesView
        providers={mockProviders}
        keys={mockKeys}
        refreshToken={0}
      />
    );

    await waitFor(() => {
      expect(screen.getByText("trace-failov")).toBeInTheDocument();
    });

    await user.click(screen.getByText("trace-failov"));

    await waitFor(() => {
      expect(
        screen.getByRole("dialog", { name: /请求详情抽屉/ })
      ).toBeInTheDocument();
    });
    expect(
      screen.getByText(/路由与故障转移决策链（2 次上游尝试）/)
    ).toBeInTheDocument();
    expect(
      screen.getByText(/错误：Injected upstream failure/)
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Explain weighted provider routing and automatic failover."
      )
    ).toBeInTheDocument();
  });
});
