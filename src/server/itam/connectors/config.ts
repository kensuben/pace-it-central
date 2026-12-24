import { z } from "zod";

import type { Prisma } from "@/generated/prisma/client";
import { isSafeAdminServiceUrl } from "@/lib/security";
import { decryptSecret, encryptSecret } from "@/server/crypto";
import { getPrismaClient } from "@/server/db/client";
import { AppError } from "@/server/errors";
import { type ItamActor, parseInput, runMutation, writeAudit } from "@/server/itam/organizationService";

import type { ConnectorSource } from "./types";

const baseUrl = z
  .string()
  .trim()
  .max(500)
  .transform((value) => value.replace(/\/+$/, ""))
  .refine(
    (value) => value === "" || (isSafeAdminServiceUrl(value) && !/[?#]/.test(value)),
    "Must be an http(s) URL without credentials, query or fragment; cloud metadata hosts are blocked.",
  );
const secret = z.string().trim().max(4000).optional();
const shortText = (max: number) => z.string().trim().max(max);
const numericId = z.string().trim().regex(/^\d{0,12}$/, "Must be a number.");

const commonShape = {
  baseUrl,
  syncIntervalMinutes: z.number().int().min(5).max(10_080),
  autoPushTickets: z.boolean(),
  syncDirection: z.enum(["PULL", "PUSH", "BOTH"]),
};
const commonDefaults = {
  baseUrl: "",
  syncIntervalMinutes: 60,
  autoPushTickets: false,
  syncDirection: "PULL" as const,
};

const glpiSettings = z.object(commonShape);
const jiraSettings = z.object({
  ...commonShape,
  deployment: z.enum(["CLOUD", "DATA_CENTER"]),
  email: shortText(254),
  projectKey: shortText(64).regex(/^([A-Za-z][A-Za-z0-9_]*)?$/, "Invalid project key."),
  issueType: shortText(100),
  workspaceId: shortText(100).regex(/^[A-Za-z0-9-]*$/, "Invalid workspace id."),
  objectSchemaId: numericId,
  objectTypeId: numericId,
  aqlQuery: shortText(1000),
});

export type GlpiSettings = z.infer<typeof glpiSettings>;
export type JiraSettings = z.infer<typeof jiraSettings>;
export type GlpiConfig = GlpiSettings & { isEnabled: boolean; appToken: string; userToken: string };
export type JiraConfig = JiraSettings & { isEnabled: boolean; apiToken: string };

const SPECS = {
  GLPI: {
    key: "glpi",
    settings: glpiSettings,
    defaults: commonDefaults satisfies GlpiSettings,
    secretKeys: ["appToken", "userToken"],
  },
  JIRA: {
    key: "jira",
    settings: jiraSettings,
    defaults: {
      ...commonDefaults,
      deployment: "CLOUD",
      email: "",
      projectKey: "",
      issueType: "Task",
      workspaceId: "",
      objectSchemaId: "",
      objectTypeId: "",
      aqlQuery: "",
    } satisfies JiraSettings,
    secretKeys: ["apiToken"],
  },
} as const;

export const connectorSchema = z.enum(["GLPI", "JIRA"]);

const glpiPatch = z.strictObject({
  ...glpiSettings.partial().shape,
  isEnabled: z.boolean().optional(),
  appToken: secret,
  userToken: secret,
});
const jiraPatch = z.strictObject({
  ...jiraSettings.partial().shape,
  isEnabled: z.boolean().optional(),
  apiToken: secret,
});

type StoredRow = { configJson: unknown; secretsEnc: string | null; isEnabled: boolean } | null;
interface Stored {
  isEnabled: boolean;
  settings: Record<string, unknown> & { baseUrl: string };
  secrets: Record<string, string>;
}

function decodeSecrets(secretsEnc: string | null | undefined): Record<string, string> {
  if (!secretsEnc) return {};
  try {
    return z.record(z.string(), z.string()).parse(JSON.parse(decryptSecret(secretsEnc)));
  } catch {
    // Typically a rotated ENCRYPTION_KEY: treat as unconfigured so the admin can re-enter them.
    console.error("Stored connector secrets could not be decrypted.");
    return {};
  }
}

function decode(source: ConnectorSource, row: StoredRow): Stored {
  const { settings, defaults } = SPECS[source];
  const parsed = settings.safeParse({ ...defaults, ...(row?.configJson as object | undefined) });
  return {
    isEnabled: row?.isEnabled ?? false,
    settings: parsed.success ? parsed.data : { ...defaults },
    secrets: decodeSecrets(row?.secretsEnc),
  };
}

function originOf(url: string): string {
  return url ? new URL(url).origin : "";
}

/** Applies a partial update. Blank secrets keep the stored value, but never follow a new host. */
function merge(source: ConnectorSource, current: Stored, input: unknown): Stored {
  const patch: Record<string, unknown> = parseInput(source === "GLPI" ? glpiPatch : jiraPatch, input ?? {});
  const settings = { ...current.settings };
  const secretKeys: readonly string[] = SPECS[source].secretKeys;
  const secrets: Record<string, string> = {};
  let isEnabled = current.isEnabled;
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined || secretKeys.includes(key)) continue;
    if (key === "isEnabled") isEnabled = value as boolean;
    else settings[key] = value;
  }
  const movedHost = originOf(settings.baseUrl) !== originOf(current.settings.baseUrl);
  for (const key of secretKeys) {
    const next = patch[key] as string | undefined;
    if (next) secrets[key] = next;
    else if (current.secrets[key]) {
      if (movedHost) {
        throw new AppError("SECRET_REQUIRED", "The base URL changed to another host: re-enter all tokens.", 400);
      }
      secrets[key] = current.secrets[key];
    }
  }
  return { isEnabled, settings, secrets };
}

/** Why the connector cannot be used yet, or null when it can. */
export function missingSetting(source: ConnectorSource, config: GlpiConfig | JiraConfig): string | null {
  if (!config.baseUrl) return "Base URL is not configured.";
  if (source === "GLPI") return (config as GlpiConfig).userToken ? null : "User token is not configured.";
  const jira = config as JiraConfig;
  if (!jira.apiToken) return "API token / PAT is not configured.";
  return jira.deployment === "CLOUD" && !jira.email ? "Account email is required for Jira Cloud." : null;
}

function runtime(source: ConnectorSource, stored: Stored): GlpiConfig | JiraConfig {
  const blanks = Object.fromEntries(SPECS[source].secretKeys.map((key) => [key, ""]));
  return { ...stored.settings, ...blanks, ...stored.secrets, isEnabled: stored.isEnabled } as unknown as
    | GlpiConfig
    | JiraConfig;
}

const findRow = (source: ConnectorSource) =>
  getPrismaClient().integrationConfig.findUnique({ where: { key: SPECS[source].key } });

/** Decrypted runtime config, optionally with unsaved overrides (used by "Test connection"). Server-only. */
export async function loadConnectorConfig(source: "GLPI", overrides?: unknown): Promise<GlpiConfig>;
export async function loadConnectorConfig(source: "JIRA", overrides?: unknown): Promise<JiraConfig>;
export async function loadConnectorConfig(
  source: ConnectorSource,
  overrides?: unknown,
): Promise<GlpiConfig | JiraConfig>;
export async function loadConnectorConfig(source: ConnectorSource, overrides?: unknown) {
  const current = decode(source, await findRow(source));
  return runtime(source, overrides === undefined ? current : merge(source, current, overrides));
}

function publicView(source: ConnectorSource, stored: Stored) {
  const flags = Object.fromEntries(
    SPECS[source].secretKeys.map((key) => [`${key}Configured`, Boolean(stored.secrets[key])]),
  );
  return { ...stored.settings, ...flags, isEnabled: stored.isEnabled };
}

/** Never contains secret values. */
export async function getPublicConnectorConfigs() {
  const [glpi, jira] = await Promise.all([findRow("GLPI"), findRow("JIRA")]);
  return {
    glpi: publicView("GLPI", decode("GLPI", glpi)),
    jira: publicView("JIRA", decode("JIRA", jira)),
  };
}

export async function saveConnectorConfig(source: ConnectorSource, input: unknown, actor: ItamActor) {
  const { key } = SPECS[source];
  return runMutation(async (tx) => {
    const before = decode(source, await tx.integrationConfig.findUnique({ where: { key } }));
    const next = merge(source, before, input);
    const missing = next.isEnabled ? missingSetting(source, runtime(source, next)) : null;
    if (missing) throw new AppError("CONNECTOR_NOT_CONFIGURED", `Cannot enable: ${missing}`, 400);
    const data = {
      configJson: next.settings as Prisma.InputJsonValue,
      secretsEnc: Object.keys(next.secrets).length ? encryptSecret(JSON.stringify(next.secrets)) : null,
      isEnabled: next.isEnabled,
      updatedById: actor.id,
    };
    const saved = await tx.integrationConfig.upsert({ where: { key }, create: { key, ...data }, update: data });
    const view = publicView(source, next);
    await writeAudit(tx, actor, "INTEGRATION_UPDATE", "IntegrationConfig", saved.id, publicView(source, before), view);
    return view;
  });
}
