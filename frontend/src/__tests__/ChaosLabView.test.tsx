import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ChaosLabView } from "../views/ChaosLabView";
import { mockLoadTestResult, mockProviders } from "./fixtures";

describe("ChaosLabView", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("sends chat completion and displays parsed gateway headers", async () => {
    const user = userEvent.setup();
    const onDataChanged = vi.fn();
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [
            {
              index: 0,
              message: {
                role: "assistant",
                content: "Circuit breakers recover via half-open probes.",
              },
              finish_reason: "stop",
            },
          ],
          usage: { prompt_tokens: 12, completion_tokens: 18, total_tokens: 30 },
        }),
        {
          status: 200,
          headers: {
            "Content-Type": "application/json",
            "X-Cache": "HIT-SEMANTIC",
            "X-Gateway-Provider": "primary-gpt4o",
            "X-Gateway-Model": "gpt-4o",
            "X-Gateway-Latency-Ms": "2.450",
            "X-Gateway-Fallback-Count": "0",
            "X-Gateway-Request-Id": "req-123",
          },
        }
      )
    );
    vi.stubGlobal("fetch", fetchMock);

    render(
      <ChaosLabView providers={mockProviders} onDataChanged={onDataChanged} />
    );

    await user.click(screen.getByRole("button", { name: /send completion/i }));

    await waitFor(() => {
      expect(
        screen.getByText("Circuit breakers recover via half-open probes.")
      ).toBeInTheDocument();
    });
    expect(screen.getByText("HIT-SEMANTIC")).toBeInTheDocument();
    expect(screen.getAllByText("primary-gpt4o").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("2.5 ms")).toBeInTheDocument();
    expect(screen.getByText("30 tok")).toBeInTheDocument();
    expect(onDataChanged).toHaveBeenCalled();
  });

  it("runs outage failover scenario chip by injecting 502 then sending completion", async () => {
    const user = userEvent.setup();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify(mockProviders[0]), { status: 200 })
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            choices: [
              {
                index: 0,
                message: {
                  role: "assistant",
                  content: "Recovered via backup-deepseek.",
                },
                finish_reason: "stop",
              },
            ],
          }),
          {
            status: 200,
            headers: {
              "X-Cache": "BYPASS",
              "X-Gateway-Provider": "backup-deepseek",
              "X-Gateway-Model": "deepseek-chat",
              "X-Gateway-Latency-Ms": "210.0",
              "X-Gateway-Fallback-Count": "1",
            },
          }
        )
      );
    vi.stubGlobal("fetch", fetchMock);

    render(<ChaosLabView providers={mockProviders} onDataChanged={vi.fn()} />);

    await user.click(
      screen.getByRole("button", { name: /outage failover test/i })
    );

    await waitFor(() => {
      expect(
        screen.getByText("Recovered via backup-deepseek.")
      ).toBeInTheDocument();
    });
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/providers/primary-gpt4o/chaos",
      expect.objectContaining({ method: "POST" })
    );
    expect(fetchMock).toHaveBeenCalledWith(
      "/v1/chat/completions",
      expect.objectContaining({ method: "POST" })
    );
  });

  it("applies chaos fault injection settings for selected provider", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(mockProviders[0]), { status: 200 })
    );
    vi.stubGlobal("fetch", fetchMock);

    render(<ChaosLabView providers={mockProviders} onDataChanged={vi.fn()} />);

    await user.selectOptions(screen.getByLabelText("Force Status"), "503");
    await user.click(screen.getByRole("button", { name: /apply fault/i }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/providers/primary-gpt4o/chaos",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({
            force_status: 503,
            extra_latency_ms: 0,
            error_rate: 0,
            enabled: true,
          }),
        })
      );
    });
  });

  it("executes async load test and renders structured telemetry results", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(mockLoadTestResult), { status: 200 })
    );
    vi.stubGlobal("fetch", fetchMock);

    render(<ChaosLabView providers={mockProviders} onDataChanged={vi.fn()} />);

    await user.click(screen.getByRole("button", { name: /run load test/i }));

    await waitFor(() => {
      expect(screen.getByText("23.5 req/s")).toBeInTheDocument();
    });
    expect(screen.getByText("20/20")).toBeInTheDocument();
    expect(screen.getByText(/6 \/ 8 \(70\.0%\)/)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/lab/load-test",
      expect.objectContaining({ method: "POST" })
    );
  });
});
