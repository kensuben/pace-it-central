import type { AlertSourceAdapter } from "./types";
import { createWazuhAdapter } from "./wazuhAdapter";

/** Register new Firewall / Entra ID / EDR adapters here, keyed by AlertSource.type. */
const registry: Partial<Record<AlertSourceAdapter["sourceType"], () => AlertSourceAdapter>> = {
  WAZUH: () => createWazuhAdapter(),
};

export function getAlertSourceAdapter(type: AlertSourceAdapter["sourceType"]): AlertSourceAdapter | null {
  return registry[type]?.() ?? null;
}

export * from "./types";
