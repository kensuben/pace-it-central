import { isAllowedAgentIp } from "@/lib/security";

export interface PrometheusSample {
  name: string;
  labels: string;
  value: number;
}

/** The value is the last whitespace-delimited token; label values may contain spaces. */
export function parsePrometheus(text: string): PrometheusSample[] {
  const samples: PrometheusSample[] = [];
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const value = Number(line.slice(line.search(/\S+$/)));
    const match = /^([a-zA-Z_:][\w:]*)(?:\{(.*)\})?\s/.exec(line);
    if (match && Number.isFinite(value)) samples.push({ name: match[1], labels: match[2] ?? "", value });
  }
  return samples;
}

export interface NodeMetrics {
  /** Cumulative counters: utilisation is the delta between two snapshots. */
  cpu: { idleSeconds: number; totalSeconds: number; cores: number; load1: number | null };
  memory: { totalBytes: number; usedBytes: number; percent: number } | null;
  disk: { totalBytes: number; usedBytes: number; percent: number } | null;
}

function usage(total: number | undefined, free: number | undefined) {
  if (!total || free === undefined) return null;
  const usedBytes = Math.max(0, total - free);
  return { totalBytes: total, usedBytes, percent: Math.round((usedBytes / total) * 1000) / 10 };
}

export function summarizeNodeMetrics(samples: PrometheusSample[]): NodeMetrics {
  const first = (name: string, label = "") => samples.find((s) => s.name === name && s.labels.includes(label))?.value;
  const cpu = samples.filter((s) => s.name === "node_cpu_seconds_total");
  const sum = (list: PrometheusSample[]) => list.reduce((total, s) => total + s.value, 0);
  return {
    cpu: {
      idleSeconds: sum(cpu.filter((s) => s.labels.includes('mode="idle"'))),
      totalSeconds: sum(cpu),
      cores: new Set(cpu.map((s) => /cpu="([^"]*)"/.exec(s.labels)?.[1])).size,
      load1: first("node_load1") ?? null,
    },
    memory: usage(first("node_memory_MemTotal_bytes"), first("node_memory_MemAvailable_bytes")),
    disk: usage(
      first("node_filesystem_size_bytes", 'mountpoint="/"'),
      first("node_filesystem_avail_bytes", 'mountpoint="/"'),
    ),
  };
}

export async function fetchNodeMetrics(ip: string, port = 9100): Promise<NodeMetrics> {
  if (!isAllowedAgentIp(ip)) throw new Error("Only private or loopback IPv4 agent addresses are allowed.");
  const response = await fetch(`http://${ip}:${port}/metrics`, {
    redirect: "manual",
    cache: "no-store",
    signal: AbortSignal.timeout(3000),
  });
  if (!response.ok) throw new Error(`Node Exporter returned HTTP ${response.status}.`);
  return summarizeNodeMetrics(parsePrometheus(await response.text()));
}
