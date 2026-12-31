import { z } from "zod";

/**
 * Small local models return the right content in the wrong shape: a string where a list was asked for, null for an
 * empty list, an object per line. These helpers accept those shapes. They never invent content.
 */
export function toText(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) return value.map(toText).filter(Boolean).join("\n");
  if (value && typeof value === "object") return Object.values(value).map(toText).filter(Boolean).join(": ");
  return "";
}

export function toList(value: unknown): unknown[] {
  if (value === null || value === undefined || value === "") return [];
  if (Array.isArray(value)) return value;
  if (typeof value === "string") return value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  return [value];
}

export const textLines = (maxItems: number, maxChars = 1000) =>
  z.unknown().optional().transform((value) =>
    toList(value)
      .map((item) => toText(item).slice(0, maxChars))
      .filter(Boolean)
      .slice(0, maxItems),
  );
