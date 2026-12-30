/** Masks personal data and secrets before any text leaves for an LLM provider. */

const SECRET_KEY = /pass(word|wd)?|secret|token|api[-_]?key|authorization|cookie|private[-_]?key|credential/i;

/** Order matters: secrets first, so an e-mail inside a connection string is not left half-masked. */
const PATTERNS: readonly [label: string, pattern: RegExp][] = [
  ["PRIVATE_KEY", /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g],
  ["JWT", /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}(?:\.[A-Za-z0-9_-]+)?/g],
  ["AUTH", /\b(?:Bearer|Basic)\s+[A-Za-z0-9+/_.=-]{8,}/gi],
  ["URL_CREDENTIAL", /(?<=:\/\/)[^\s/:@]+:[^\s/@]+(?=@)/g],
  ["API_KEY", /\b(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,})/g],
  ["SECRET", /(?<=\b(?:password|passwd|pwd|secret|token|api[-_]?key)["']?\s*[=:]\s*["']?)[^\s"',;&}]{3,}/gi],
  ["EMAIL", /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}\b/g],
  ["PHONE", /(?<![\d.])(?:\+84|84|0)[35789]\d{8}(?![\d.])/g],
  ["CCCD", /(?<![\d.:-])0\d{11}(?![\d.:-])/g],
];

export interface Redactor {
  text(value: string): string;
  value(value: unknown): unknown;
}

/** One redactor per prompt: the same value always maps to the same placeholder, so correlation survives. */
export function createRedactor(): Redactor {
  const seen = new Map<string, string>();
  const counters = new Map<string, number>();
  const placeholder = (label: string, raw: string) => {
    const id = `${label}:${raw.toLowerCase()}`;
    let mask = seen.get(id);
    if (!mask) {
      const next = (counters.get(label) ?? 0) + 1;
      counters.set(label, next);
      mask = `[${label}_${next}]`;
      seen.set(id, mask);
    }
    return mask;
  };
  const text = (input: string) =>
    PATTERNS.reduce((out, [label, pattern]) => out.replace(pattern, (raw) => placeholder(label, raw)), input);
  const value = (input: unknown): unknown => {
    if (typeof input === "string") return text(input);
    if (Array.isArray(input)) return input.map(value);
    if (input && typeof input === "object" && !(input instanceof Date)) {
      return Object.fromEntries(
        Object.entries(input).map(([key, item]) => [
          key,
          SECRET_KEY.test(key) && typeof item === "string" && item ? placeholder("SECRET", item) : value(item),
        ]),
      );
    }
    return input;
  };
  return { text, value };
}
