/**
 * @vitest-environment jsdom
 */
import "@testing-library/jest-dom/vitest";

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const FAKE_MINTED_TOKEN = "FAKE_MINTED_TOKEN_0123456789ABCDEF";
const FAKE_METRICS_TOKEN = "FAKE_METRICS_TOKEN_0123456789ABCDEF";

const apiRequestMock = vi.fn();
const reloadMock = vi.fn();

vi.mock("@/components/itam/api", () => ({
  useUser: () => ({ id: "u-1", username: "admin", role: "ADMIN" }),
  useResource: (url: string | null) => {
    if (url === "/api/soc/agents") {
      return {
        loading: false,
        error: null,
        reload: reloadMock,
        data: {
          available: true,
          agents: [],
          groups: [{ name: "default" }],
          manager: {
            version: "5.0.0",
            hostname: "wazuh-mgr",
            type: "master",
            status: "connected",
            managerHost: "wazuh.example.test",
          },
          indexer: { available: true, status: "green" },
          metricsCollector: {
            ingestUrl: "https://itcentral.example.test/api/soc/metrics/ingest",
            ingestToken: FAKE_METRICS_TOKEN,
          },
          summary: { total: 0, active: 0, disconnected: 0, never_connected: 0, pending: 0 },
        },
      };
    }
    if (url === "/api/soc/agents/tokens") {
      return {
        loading: false,
        error: null,
        reload: reloadMock,
        data: { available: true, tokens: [] },
      };
    }
    return { loading: false, error: null, reload: reloadMock, data: null };
  },
  apiRequest: (...args: unknown[]) => apiRequestMock(...args),
}));

import { AgentsConsole } from "@/app/soc/agents/agents-console";
import { EnrollModal } from "@/app/soc/devices/modals";

let capturedBlobs: Blob[] = [];
let capturedDownloads: string[] = [];
const createObjectURLMock = vi.fn((blob: Blob) => {
  capturedBlobs.push(blob);
  return `blob:mock-${capturedBlobs.length}`;
});
const revokeObjectURLMock = vi.fn();
const writeTextMock = vi.fn(async () => {});

beforeEach(() => {
  capturedBlobs = [];
  capturedDownloads = [];
  apiRequestMock.mockReset();
  reloadMock.mockReset();
  createObjectURLMock.mockClear();
  revokeObjectURLMock.mockClear();
  writeTextMock.mockClear();
  const storageSetItemSpy = vi.spyOn(Storage.prototype, "setItem");
  void storageSetItemSpy;

  Object.defineProperty(globalThis.URL, "createObjectURL", {
    configurable: true,
    value: createObjectURLMock,
  });
  Object.defineProperty(globalThis.URL, "revokeObjectURL", {
    configurable: true,
    value: revokeObjectURLMock,
  });
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: writeTextMock },
  });
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    capturedDownloads.push(this.download);
  });
  // jsdom does not implement HTMLDialogElement.showModal natively.
  if (!HTMLDialogElement.prototype.showModal) {
    HTMLDialogElement.prototype.showModal = function () {
      this.setAttribute("open", "");
    };
  }
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

async function openDeployTab() {
  render(<AgentsConsole />);
  const deployTab = await screen.findByRole("tab", { name: /deploy/i });
  fireEvent.click(deployTab);
}

describe("Deploy agent UI hardening (Part 2)", () => {
  it("removes paste/embed controls, shows minted token separately masked by default, keeps scripts token-free, and allows copy/clear", async () => {
    apiRequestMock.mockResolvedValue({
      data: { token: { id: "tk-1", token: FAKE_MINTED_TOKEN } },
    });

    await openDeployTab();

    expect(screen.queryByLabelText(/Enrollment token \(optional paste\)/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Embed metrics token in script/i)).not.toBeInTheDocument();

    // "Copy metrics token" remains available.
    const copyMetricsBtn = screen.getByRole("button", { name: /Copy metrics token/i });
    fireEvent.click(copyMetricsBtn);
    await waitFor(() => expect(writeTextMock).toHaveBeenCalledWith(FAKE_METRICS_TOKEN));

    // Mint a new token.
    fireEvent.click(screen.getByRole("button", { name: /Mint Token/i }));
    const tokenInput = await screen.findByLabelText("Minted enrollment token");
    expect(tokenInput).toHaveAttribute("type", "password");
    expect(tokenInput).toHaveValue(FAKE_MINTED_TOKEN);
    expect(screen.getByText(/Wazuh only returns this token once/i)).toBeInTheDocument();

    // No script block contains the minted or metrics token, and nothing leaked into localStorage or URL.
    const pres = Array.from(document.querySelectorAll("pre"));
    expect(pres.length).toBeGreaterThanOrEqual(2);
    for (const pre of pres) {
      expect(pre.textContent).not.toContain(FAKE_MINTED_TOKEN);
      expect(pre.textContent).not.toContain(FAKE_METRICS_TOKEN);
    }
    expect(Storage.prototype.setItem).not.toHaveBeenCalled();
    expect(window.location.href).not.toContain(FAKE_MINTED_TOKEN);

    // Toggle reveal / hide and copy token.
    fireEvent.click(screen.getByRole("button", { name: /^Show$/i }));
    expect(tokenInput).toHaveAttribute("type", "text");
    fireEvent.click(screen.getByRole("button", { name: /^Hide$/i }));
    expect(tokenInput).toHaveAttribute("type", "password");

    fireEvent.click(screen.getByRole("button", { name: /Copy token/i }));
    await waitFor(() => expect(writeTextMock).toHaveBeenCalledWith(FAKE_MINTED_TOKEN));

    // Clear removes the token from the screen.
    fireEvent.click(screen.getByRole("button", { name: /^Clear$/i }));
    expect(screen.queryByLabelText("Minted enrollment token")).not.toBeInTheDocument();
  });

  it("downloads raw LF-only .sh scripts starting with shebang on Ubuntu, RHEL, and macOS tabs and revokes object URLs", async () => {
    await openDeployTab();

    for (const osName of ["Ubuntu / Debian", "RHEL / Rocky / Alma", "macOS"]) {
      fireEvent.click(screen.getByRole("tab", { name: osName }));
      if (osName === "macOS") {
        // Ensure exact version is set (default is 5.0.0 from manager mock).
        expect(screen.getByText(/sudo bash pace-wazuh-agent\.sh/i)).toBeInTheDocument();
      }
      const downloadButtons = screen.getAllByRole("button", { name: /Download \.sh/i });
      expect(downloadButtons).toHaveLength(2);
      expect(screen.getByText(/sudo bash pace-wazuh-agent\.sh/i)).toBeInTheDocument();
      expect(screen.getByText(/sudo bash pace-metrics\.sh/i)).toBeInTheDocument();
      expect(screen.getAllByText(/Windows text editor/i).length).toBe(2);

      const startIdx = capturedBlobs.length;
      fireEvent.click(downloadButtons[0]!);
      fireEvent.click(downloadButtons[1]!);

      expect(capturedDownloads.slice(startIdx)).toEqual(["pace-wazuh-agent.sh", "pace-metrics.sh"]);
      for (const blob of capturedBlobs.slice(startIdx)) {
        const text = await blob.text();
        expect(text.startsWith("#!/usr/bin/env bash\n")).toBe(true);
        expect(text).not.toContain("\r");
        expect(text).not.toContain(FAKE_METRICS_TOKEN);
      }
    }
    expect(revokeObjectURLMock).toHaveBeenCalledTimes(6);
  });

  it("adds Download .sh for Ubuntu / Debian in EnrollModal with LF-only output and URL revocation", async () => {
    render(
      <EnrollModal
        enrollment={{ managerHost: "wazuh.example.test", managerVersion: "5.0.0" }}
        onClose={() => {}}
      />,
    );

    const downloadBtn = screen.getByRole("button", { name: /Download \.sh/i });
    expect(screen.getByText(/sudo bash pace-wazuh-agent\.sh/i)).toBeInTheDocument();
    expect(screen.getByText(/Windows text editor/i)).toBeInTheDocument();

    fireEvent.click(downloadBtn);
    expect(capturedDownloads).toEqual(["pace-wazuh-agent.sh"]);
    const text = await capturedBlobs[0]!.text();
    expect(text.startsWith("#!/usr/bin/env bash\n")).toBe(true);
    expect(text).not.toContain("\r");
    expect(revokeObjectURLMock).toHaveBeenCalledTimes(1);
  });
});
