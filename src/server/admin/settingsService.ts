import { z } from "zod";

import type { Prisma } from "@/generated/prisma/client";
import { getWazuhApiCredentials, getWazuhIndexerConfig } from "@/lib/env";
import { isSafeAdminServiceUrl, isSafePublicUrl } from "@/lib/security";
import type { SessionUser } from "@/server/auth";
import { decryptSecret, encryptSecret } from "@/server/crypto";
import { getPrismaClient } from "@/server/db/client";
import { AppError } from "@/server/errors";
import { isIpOrCidr } from "@/server/soc/activeResponseService";

// Stored shapes must match the consumers: wazuhClient, llmProvider, emailService,
// notifierService and vigilEngine. Secrets are one AES-GCM encrypted JSON object per key.

const line = (max: number) =>
  z.string().trim().max(max).regex(/^[^\r\n]*$/, "Line breaks are not allowed.").default("");
const serviceUrl = line(500).refine(
  (value) => !value || isSafeAdminServiceUrl(value),
  "Use an http(s) URL without credentials; cloud metadata addresses are blocked.",
);
const secret = z.string().max(2000).optional();
const clear = z.boolean().optional();
const percent = z.number().int().min(1).max(100);
const flag = z.boolean().default(false);

const sectionSchemas = {
  wazuh: z.strictObject({
    managerUrl: serviceUrl,
    apiUser: line(128),
    indexerUrl: serviceUrl,
    indexerUser: line(128),
    apiPassword: secret,
    clearApiPassword: clear,
    indexerPassword: secret,
    clearIndexerPassword: clear,
  }),
  llm: z
    .strictObject({
      enabled: flag,
      provider: z.enum(["ANTHROPIC", "GEMINI", "OPENAI_COMPAT"]),
      model: line(128),
      knowledgeModel: line(128).default(""),
      baseUrl: serviceUrl,
      apiKey: secret,
      clearApiKey: clear,
    })
    .refine((value) => !value.enabled || value.provider !== "OPENAI_COMPAT" || value.baseUrl !== "", {
      message: "A base URL is required for OpenAI-compatible providers.",
      path: ["baseUrl"],
    }),
  smtp: z.strictObject({
    host: line(253).refine(
      (value) => !value || (/^[a-zA-Z0-9.:[\]-]+$/.test(value) && isSafeAdminServiceUrl(`http://${value}`)),
      "Enter a host name or IP address without a scheme or port.",
    ),
    port: z.number().int().min(1).max(65535).default(587),
    secure: flag,
    user: line(254),
    from: line(254),
    to: line(1000),
    allowSelfSigned: flag,
    password: secret,
    clearPassword: clear,
  }),
  notifications: z.strictObject({
    emailEnabled: flag,
    slackEnabled: flag,
    ipWhitelist: z.array(z.union([z.ipv4(), z.ipv6()], "Each entry must be an IP address.")).max(500).default([]),
    // Webhook URLs embed their own token, so they are handled as a secret.
    webhookUrl: z
      .string()
      .trim()
      .max(2000)
      .refine((value) => !value || isSafePublicUrl(value), "The webhook must be a public http(s) URL.")
      .optional(),
    clearWebhookUrl: clear,
  }),
  thresholds: z.strictObject({
    cpuWarning: percent,
    memoryWarning: percent,
    diskCritical: percent,
    autoTicketSeverity: z.enum(["CRITICAL", "HIGH", "NONE"]),
    investigationV2Mode: z.enum(["off", "shadow", "enforce"]).optional().default("enforce"),
    activeResponseMode: z.enum(["dry_run", "live"]).optional().default("dry_run"),
    activeResponseAllowlist: z
      .array(z.string().trim().refine(isIpOrCidr, "Each entry must be an IP address or CIDR range."))
      .max(200)
      .optional()
      .default([]),
  }),
  sso: z
    .strictObject({
      enabled: flag,
      providerName: line(80),
      issuerUrl: line(500).refine(
        (value) => !value || (value.startsWith("https://") && isSafePublicUrl(value)),
        "Issuer URL must be a public https:// URL.",
      ),
      clientId: line(256),
      clientSecret: secret,
      clearClientSecret: clear,
      allowedDomains: z
        .array(
          z
            .string()
            .trim()
            .toLowerCase()
            .regex(/^[a-z0-9.-]+\.[a-z]{2,}$/, "Enter valid domain names (e.g. pace.edu.vn)."),
        )
        .max(20)
        .default(["pace.edu.vn"]),
      autoProvision: flag,
    })
    .refine(
      (value) => !value.enabled || (value.issuerUrl !== "" && value.clientId !== ""),
      { message: "Issuer URL and Client ID are required when SSO is enabled.", path: ["issuerUrl"] },
    ),
};

export const updateSettingsSchema = z
  .strictObject(sectionSchemas)
  .partial()
  .refine((value) => Object.keys(value).length > 0, "Nothing to update.");

export type SettingsKey = keyof typeof sectionSchemas;

const SECRET_FIELDS: Record<SettingsKey, readonly string[]> = {
  wazuh: ["apiPassword", "indexerPassword"],
  llm: ["apiKey"],
  smtp: ["password"],
  notifications: ["webhookUrl"],
  thresholds: [],
  sso: ["clientSecret"],
};

const DEFAULTS: Record<SettingsKey, Record<string, unknown>> = {
  wazuh: { managerUrl: "", apiUser: "", indexerUrl: "", indexerUser: "" },
  llm: { enabled: false, provider: "ANTHROPIC", model: "", knowledgeModel: "", baseUrl: "" },
  smtp: { host: "", port: 587, secure: false, user: "", from: "", to: "", allowSelfSigned: false },
  notifications: { emailEnabled: false, slackEnabled: false, ipWhitelist: [] },
  thresholds: {
    cpuWarning: 80,
    memoryWarning: 85,
    diskCritical: 90,
    autoTicketSeverity: "HIGH",
    investigationV2Mode: "enforce",
  },
  sso: {
    enabled: false,
    providerName: "Google Workspace / Entra ID",
    issuerUrl: "",
    clientId: "",
    allowedDomains: ["pace.edu.vn"],
    autoProvision: false,
  },
};

type Json = Record<string, unknown>;

const clearName = (field: string) => `clear${field[0].toUpperCase()}${field.slice(1)}`;

/** Null when a stored value exists but cannot be decrypted (for example after a key change). */
function readSecrets(stored: string | null | undefined): Record<string, string> | null {
  if (!stored) return {};
  try {
    return JSON.parse(decryptSecret(stored)) as Record<string, string>;
  } catch {
    return null;
  }
}

/** Only known, non-secret fields leave the database row. */
function publicConfig(key: SettingsKey, stored: unknown): Json {
  const json = (stored ?? {}) as Json;
  return Object.fromEntries(
    Object.entries(DEFAULTS[key]).map(([field, fallback]) => [field, json[field] ?? fallback]),
  );
}

export async function getSettings() {
  const rows = await getPrismaClient().integrationConfig.findMany({
    where: { key: { in: Object.keys(sectionSchemas) } },
  });
  const view = (key: SettingsKey) => {
    const row = rows.find((candidate) => candidate.key === key);
    const secrets = readSecrets(row?.secretsEnc);
    return {
      ...publicConfig(key, row?.configJson),
      ...Object.fromEntries(SECRET_FIELDS[key].map((field) => [`${field}Configured`, Boolean(secrets?.[field])])),
      saved: Boolean(row),
      secretsUnreadable: secrets === null,
    };
  };
  return {
    wazuh: view("wazuh"),
    llm: view("llm"),
    smtp: view("smtp"),
    notifications: view("notifications"),
    thresholds: view("thresholds"),
    sso: view("sso"),
    // Presence only: which integrations environment variables would supply.
    environment: {
      wazuhApi: getWazuhApiCredentials() !== null,
      wazuhIndexer: getWazuhIndexerConfig() !== null,
      llm: Boolean(
        process.env.ANTHROPIC_API_KEY?.trim() ||
          process.env.GEMINI_API_KEY?.trim() ||
          process.env.OLLAMA_BASE_URL?.trim(),
      ),
      metricsIngestTokenDedicated: Boolean(process.env.SOC_METRICS_INGEST_TOKEN?.trim()),
    },
  };
}

function isEnabled(key: SettingsKey, config: Json): boolean {
  if (key === "wazuh") return Boolean(config.managerUrl || config.indexerUrl);
  if (key === "llm") return config.enabled === true;
  if (key === "smtp") return Boolean(config.host);
  if (key === "notifications") return config.emailEnabled === true || config.slackEnabled === true;
  if (key === "sso") return config.enabled === true;
  return true;
}

async function saveSection(tx: Prisma.TransactionClient, key: SettingsKey, input: Json, actor: SessionUser) {
  const row = await tx.integrationConfig.findUnique({ where: { key } });
  const fields = SECRET_FIELDS[key];
  const config = Object.fromEntries(
    Object.entries(input).filter(([field]) => !fields.some((name) => field === name || field === clearName(name))),
  );

  let secrets = readSecrets(row?.secretsEnc);
  if (secrets === null) {
    // Never silently drop an unreadable secret: every one must be re-entered or cleared.
    if (!fields.every((field) => input[field] || input[clearName(field)])) {
      throw new AppError(
        "SECRETS_UNREADABLE",
        `Stored ${key} secrets cannot be decrypted. Re-enter or clear each of them.`,
        409,
      );
    }
    secrets = {};
  }

  // A stored API key must not be sent to a different provider or endpoint.
  const previous = (row?.configJson ?? {}) as Json;
  if (key === "llm" && row && (previous.provider !== config.provider || (previous.baseUrl ?? "") !== config.baseUrl)) {
    delete secrets.apiKey;
  }

  const updated: string[] = [];
  const cleared: string[] = [];
  for (const field of fields) {
    const value = input[field];
    if (input[clearName(field)] === true) {
      delete secrets[field];
      cleared.push(field);
    } else if (typeof value === "string" && value !== "") {
      secrets[field] = value;
      updated.push(field);
    }
  }

  const data = {
    configJson: config as Prisma.InputJsonObject,
    secretsEnc: Object.keys(secrets).length > 0 ? encryptSecret(JSON.stringify(secrets)) : null,
    isEnabled: isEnabled(key, config),
    updatedById: actor.id,
  };
  await tx.integrationConfig.upsert({ where: { key }, create: { key, ...data }, update: data });
  await tx.auditLog.create({
    data: {
      actorId: actor.id,
      actorUserId: actor.id,
      action: "admin.settings.update",
      entityType: "IntegrationConfig",
      entityId: key,
      beforeJson: row ? (publicConfig(key, row.configJson) as Prisma.InputJsonObject) : undefined,
      afterJson: { ...config, secretsUpdated: updated, secretsCleared: cleared } as Prisma.InputJsonObject,
    },
  });
}

export async function updateSettings(input: unknown, actor: SessionUser) {
  const sections = updateSettingsSchema.parse(input);
  await getPrismaClient().$transaction(async (tx) => {
    for (const [key, value] of Object.entries(sections)) {
      if (value) await saveSection(tx, key as SettingsKey, value as Json, actor);
    }
  });
  return getSettings();
}
