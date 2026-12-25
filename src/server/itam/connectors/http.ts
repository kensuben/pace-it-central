import { isSafeAdminServiceUrl } from "@/lib/security";
import { AppError } from "@/server/errors";

export const REQUEST_TIMEOUT_MS = 12_000;

export class ConnectorError extends AppError {
  constructor(
    message: string,
    /** HTTP status returned by the external system, when there was a response. */
    public readonly upstreamStatus?: number,
  ) {
    super("CONNECTOR_ERROR", message, 502);
    this.name = "ConnectorError";
  }
}

export function assertServiceUrl(url: string): void {
  if (!isSafeAdminServiceUrl(url)) throw new ConnectorError("The connector base URL is not allowed.");
}

export function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/** Trimmed non-empty string (numbers are stringified), otherwise undefined. */
export function text(value: unknown): string | undefined {
  if (typeof value !== "string" && typeof value !== "number") return undefined;
  return String(value).trim() || undefined;
}

/** Flattens the error shapes of GLPI (`[code, message]`) and Jira (`errorMessages` / `errors`). */
function upstreamMessage(data: unknown): string {
  if (Array.isArray(data)) return data.filter((item) => typeof item === "string").join(": ");
  const body = record(data);
  return [
    ...list(body.errorMessages),
    ...Object.entries(record(body.errors)).map(([key, value]) => `${key}: ${String(value)}`),
    body.message,
  ]
    .filter((item) => typeof item === "string" && item)
    .join("; ");
}

export async function requestJson(
  system: string,
  url: string,
  options: { method?: string; headers: Record<string, string>; body?: unknown; secrets?: string[] },
): Promise<{ data: unknown; headers: Headers }> {
  const { method = "GET", headers, body, secrets = [] } = options;
  let response: Response;
  let payload: string;
  try {
    response = await fetch(url, {
      method,
      headers: {
        Accept: "application/json",
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: "manual",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    payload = await response.text();
  } catch (error) {
    const timedOut = error instanceof Error && error.name === "TimeoutError";
    throw new ConnectorError(`${system} ${timedOut ? "did not respond in time" : "could not be reached"}.`);
  }
  if (response.type === "opaqueredirect" || (response.status >= 300 && response.status < 400)) {
    throw new ConnectorError(`${system} answered with a redirect. Check the base URL.`, response.status);
  }
  let data: unknown;
  try {
    data = payload ? JSON.parse(payload) : null;
  } catch {
    if (response.ok) throw new ConnectorError(`${system} did not return JSON. Check the base URL.`, response.status);
  }
  if (!response.ok) {
    let detail = upstreamMessage(data);
    for (const secret of secrets) if (secret) detail = detail.split(secret).join("***");
    throw new ConnectorError(
      `${system} request failed (HTTP ${response.status})${detail ? `: ${detail.slice(0, 300)}` : "."}`,
      response.status,
    );
  }
  return { data, headers: response.headers };
}
