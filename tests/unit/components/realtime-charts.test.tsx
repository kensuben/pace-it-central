/**
 * @vitest-environment jsdom
 */
import "@testing-library/jest-dom/vitest";

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const apiFetchMock = vi.fn();

vi.mock("recharts", () => ({
  ResponsiveContainer: ({ children }: { children: ReactNode }) => (
    <div data-testid="recharts-container">{children}</div>
  ),
  LineChart: ({ children }: { children: ReactNode }) => (
    <div data-testid="recharts-line-chart">{children}</div>
  ),
  CartesianGrid: () => null,
  Legend: () => null,
  Line: () => null,
  Tooltip: () => null,
  XAxis: () => null,
  YAxis: () => null,
}));

vi.mock("@/components/soc/soc-utils", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/components/soc/soc-utils")>();
  return {
    ...original,
    apiFetch: (...args: unknown[]) => apiFetchMock(...args),
  };
});

import { RealtimeCharts } from "@/components/soc/realtime-charts";

const AGENTS_PAYLOAD = {
  available: true,
  agents: [
    {
      id: "002",
      name: "ubwsrv-01-2224",
      ip: "192.168.250.24",
      status: "active",
      group: ["local-ubwsr"],
      os: { name: "Ubuntu" },
    },
    {
      id: "003",
      name: "cloud-web-01",
      ip: "10.0.1.15",
      status: "active",
      group: ["cloud-ubwsr"],
      os: { name: "Debian" },
    },
  ],
  groups: [
    { name: "local-ubwsr", count: 1 },
    { name: "cloud-ubwsr", count: 1 },
    { name: "default", count: 0 },
  ],
};

describe("RealtimeCharts split workspace", () => {
  afterEach(() => {
    cleanup();
  });

  beforeEach(() => {
    apiFetchMock.mockReset();
    apiFetchMock.mockImplementation((url: string) => {
      if (url === "/api/soc/agents") {
        return Promise.resolve({ data: AGENTS_PAYLOAD });
      }
      if (url.startsWith("/api/soc/metrics?")) {
        return Promise.resolve({ data: { available: false, metrics: null } });
      }
      if (url.includes("agentId=002")) {
        return Promise.resolve({
          data: {
            available: true,
            metrics: [
              {
                agentId: "002",
                agentName: "ubwsrv-01-2224",
                agentIp: "192.168.250.24",
                cpu: 1.5,
                memory: 11.6,
                storage: 26,
                timestamp: "2026-12-28T10:10:02Z",
                source: "collector",
              },
            ],
            history: [
              {
                timestamp: "2026-12-28T10:10:02Z",
                cpu: 1.5,
                memory: 11.6,
                storage: 26,
              },
            ],
          },
        });
      }
      if (url.includes("agentId=003")) {
        return Promise.resolve({
          data: {
            available: true,
            metrics: [
              {
                agentId: "003",
                agentName: "cloud-web-01",
                agentIp: "10.0.1.15",
                cpu: 42.3,
                memory: 68.4,
                storage: 55,
                timestamp: "2026-12-28T10:10:02Z",
                source: "collector",
              },
            ],
            history: [
              {
                timestamp: "2026-12-28T10:10:02Z",
                cpu: 42.3,
                memory: 68.4,
                storage: 55,
              },
            ],
          },
        });
      }
      return Promise.reject(new Error(`Unexpected URL: ${url}`));
    });
  });

  it("renders group tabs, filters agents by group, and switches metrics when clicking an agent", async () => {
    render(<RealtimeCharts />);

    // Initial load selects first active agent (002) and shows its metrics
    await waitFor(() => {
      expect(screen.getByText("1.5%")).toBeInTheDocument();
      expect(screen.getByText("11.6%")).toBeInTheDocument();
      expect(screen.getByText("26%")).toBeInTheDocument();
    });

    // Both group tabs and both agents are visible in the right sidebar
    expect(screen.getByRole("tab", { name: /All\s*2/i })).toBeInTheDocument();
    const cloudTab = screen.getByRole("tab", { name: /cloud-ubwsr\s*1/i });
    expect(cloudTab).toBeInTheDocument();

    // Filter by cloud-ubwsr group
    fireEvent.click(cloudTab);
    expect(screen.queryByRole("button", { name: /ubwsrv-01-2224/i })).not.toBeInTheDocument();
    const cloudAgentBtn = screen.getByRole("button", { name: /cloud-web-01/i });
    expect(cloudAgentBtn).toBeInTheDocument();

    // Click cloud-web-01 to view its CPU / Memory / Disk
    fireEvent.click(cloudAgentBtn);
    await waitFor(() => {
      expect(screen.getByText("42.3%")).toBeInTheDocument();
      expect(screen.getByText("68.4%")).toBeInTheDocument();
      expect(screen.getByText("55%")).toBeInTheDocument();
    });

    expect(apiFetchMock).toHaveBeenCalledWith(
      "/api/soc/syscollector?agentId=003&includeHistory=true&range=1h",
      expect.any(Object),
    );
  });
});
