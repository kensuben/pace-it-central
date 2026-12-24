import { describe, expect, it } from "vitest";

import { linuxInstallCommand, windowsInstallCommand } from "@/app/soc/devices/enrollCommands";

describe("enroll commands", () => {
  it("embeds the given manager host", () => {
    expect(linuxInstallCommand("wazuh.example.test", "")).toContain("WAZUH_MANAGER='wazuh.example.test'");
    expect(windowsInstallCommand("10.1.2.3", "4.9.0")).toContain("WAZUH_MANAGER=10.1.2.3");
  });

  it("refuses shell metacharacters and incomplete input", () => {
    for (const host of ["", "a;rm -rf /", "$(id)", "a b", "x'y"]) {
      expect(linuxInstallCommand(host, "")).toBeNull();
    }
    expect(linuxInstallCommand("host", "4.9;id")).toBeNull();
    expect(windowsInstallCommand("host", "")).toBeNull();
  });
});
