import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { KeysPoliciesView } from "../views/KeysPoliciesView";
import { mockCacheStats, mockKeys, mockRouting } from "./fixtures";

describe("KeysPoliciesView", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("creates a new virtual API key and reveals the generated secret", async () => {
    const user = userEvent.setup();
    const onRefresh = vi.fn();
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          id: "new-key-1",
          prefix: "sk-gw-newk",
          name: "Staging App",
          rpm: 60,
          tpm: 40000,
          budget_usd: 15,
          spent_usd: 0,
          active: true,
          api_key: "sk-gw-newkey-secret-value",
        }),
        { status: 201 }
      )
    );
    vi.stubGlobal("fetch", fetchMock);

    render(
      <KeysPoliciesView
        keys={mockKeys}
        routing={mockRouting}
        cacheStats={mockCacheStats}
        onRefresh={onRefresh}
      />
    );

    await user.click(screen.getByRole("button", { name: /new virtual key/i }));
    await user.type(screen.getByLabelText("Key Name"), "Staging App");
    await user.click(screen.getByRole("button", { name: /^create$/i }));

    await waitFor(() => {
      expect(
        screen.getByText("sk-gw-newkey-secret-value")
      ).toBeInTheDocument();
    });
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/keys",
      expect.objectContaining({ method: "POST" })
    );
    expect(onRefresh).toHaveBeenCalled();
  });

  it("supports inline edit, active toggle, and delete on virtual keys", async () => {
    const user = userEvent.setup();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ...mockKeys[0], rpm: 240 }), {
          status: 200,
        })
      )
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);

    render(
      <KeysPoliciesView
        keys={mockKeys}
        routing={mockRouting}
        cacheStats={mockCacheStats}
        onRefresh={vi.fn()}
      />
    );

    const editButtons = screen.getAllByRole("button", { name: /^edit$/i });
    await user.click(editButtons[0]);

    const rpmInput = screen.getByLabelText("Edit RPM for Production");
    await user.clear(rpmInput);
    await user.type(rpmInput, "240");
    await user.click(screen.getByRole("button", { name: /^save$/i }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/keys/demo-prod",
        expect.objectContaining({
          method: "PATCH",
          body: JSON.stringify({ rpm: 240, tpm: 80000, budget_usd: 50 }),
        })
      );
    });

    await user.click(
      screen.getByRole("button", { name: "Delete Rate-limit demo" })
    );
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/keys/demo-tight",
        expect.objectContaining({ method: "DELETE" })
      );
    });
  });

  it("saves routing and circuit breaker policy via PUT /api/routing", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({ ...mockRouting, policy: "lowest_latency" }),
        { status: 200 }
      )
    );
    vi.stubGlobal("fetch", fetchMock);

    render(
      <KeysPoliciesView
        keys={mockKeys}
        routing={mockRouting}
        cacheStats={mockCacheStats}
        onRefresh={vi.fn()}
      />
    );

    await user.selectOptions(
      screen.getByLabelText("Routing Strategy"),
      "lowest_latency"
    );
    await user.click(
      screen.getByRole("button", { name: /save routing policy/i })
    );

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/routing",
        expect.objectContaining({
          method: "PUT",
          body: JSON.stringify({
            policy: "lowest_latency",
            failure_threshold: 3,
            recovery_timeout_sec: 15,
            half_open_max_calls: 2,
          }),
        })
      );
    });
  });

  it("updates cache config and clears cache entries", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn().mockImplementation(() =>
      Promise.resolve(
        new Response(JSON.stringify(mockCacheStats), { status: 200 })
      )
    );
    vi.stubGlobal("fetch", fetchMock);

    render(
      <KeysPoliciesView
        keys={mockKeys}
        routing={mockRouting}
        cacheStats={mockCacheStats}
        onRefresh={vi.fn()}
      />
    );

    await user.click(
      screen.getByRole("button", { name: /save cache config/i })
    );
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/cache/config",
        expect.objectContaining({ method: "PUT" })
      );
    });

    await user.click(screen.getByRole("button", { name: /clear cache/i }));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/cache/clear",
        expect.objectContaining({ method: "POST" })
      );
    });
  });
});
