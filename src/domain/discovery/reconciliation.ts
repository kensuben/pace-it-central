export type MatchMethod = "SERIAL" | "IP" | "HOSTNAME";

export interface DesignedDeviceSnapshot {
  id: string;
  hostname: string;
  serialNumber?: string | null;
  managementIp?: string | null;
  status?: string;
  floorId?: string | null;
  buildingId?: string | null;
  model?: { sku?: string | null; vendor?: { code?: string | null } | null } | null;
  ports?: Array<{ id: string; name: string }>;
}

export interface DesignedLinkSnapshot {
  id: string;
  sourcePortId: string;
  targetPortId: string;
  speedMbps?: number;
  status?: string;
  linkType?: string;
}

export interface DiscoverySnapshotLike {
  devices?: DesignedDeviceSnapshot[];
  links?: DesignedLinkSnapshot[];
}

export interface ObservedDeviceLike {
  id: string;
  ip: string;
  hostname?: string | null;
  serialNumber?: string | null;
  vendor?: string | null;
  model?: string | null;
  mac?: string | null;
  source: string;
  seenAt: string;
  interfaces?: Array<{
    id: string;
    name: string;
    mac?: string | null;
    operationalStatus?: string;
  }>;
}

export interface ObservedLinkLike {
  sourceDeviceId: string;
  sourceInterfaceId: string;
  targetDeviceId: string;
  targetInterfaceId: string;
  source: string;
  seenAt: string;
}

export interface DiscoveryBatchPayloadLike {
  devices?: ObservedDeviceLike[];
  links?: ObservedLinkLike[];
}

export interface MatchedDevicePair {
  designed: DesignedDeviceSnapshot;
  observed: ObservedDeviceLike;
  matchMethod: MatchMethod;
  drift: string[];
}

export interface ReconciledLinkPair {
  key: string;
  sourceDeviceId: string;
  targetDeviceId: string;
  sourceHostname: string;
  targetHostname: string;
}

export interface DiscoveryReconciliationResult {
  matchedDevices: MatchedDevicePair[];
  missingDevices: DesignedDeviceSnapshot[];
  shadowItDevices: ObservedDeviceLike[];
  matchedLinks: ReconciledLinkPair[];
  missingLinks: ReconciledLinkPair[];
  unexpectedLinks: ReconciledLinkPair[];
  statusByDeviceId: Record<string, "MATCHED" | "MISSING">;
  summary: {
    designedDevices: number;
    observedDevices: number;
    matchedDevices: number;
    missingDevices: number;
    shadowItDevices: number;
    matchPct: number;
    designedLinks: number;
    observedLinks: number;
    matchedLinks: number;
    missingLinks: number;
    unexpectedLinks: number;
  };
}

function normalizeSerial(value: string | null | undefined): string | null {
  const cleaned = value?.trim().toUpperCase();
  return cleaned ? cleaned : null;
}

function normalizeShortHostname(value: string | null | undefined): string | null {
  const cleaned = value?.trim().toLowerCase();
  if (!cleaned) return null;
  return cleaned.split(".")[0] || null;
}

function undirectedKey(a: string, b: string): string {
  return a < b ? `${a}<->${b}` : `${b}<->${a}`;
}

function detectDrift(designed: DesignedDeviceSnapshot, observed: ObservedDeviceLike): string[] {
  const drift: string[] = [];
  if (designed.managementIp && observed.ip && designed.managementIp.trim() !== observed.ip.trim()) {
    drift.push(`ipMismatch:${designed.managementIp}->${observed.ip}`);
  }
  const designedHost = normalizeShortHostname(designed.hostname);
  const observedHost = normalizeShortHostname(observed.hostname);
  if (designedHost && observedHost && designedHost !== observedHost) {
    drift.push(`hostnameMismatch:${designed.hostname}->${observed.hostname}`);
  }
  return drift;
}

export function reconcileDiscoveryRun(
  snapshot: DiscoverySnapshotLike,
  batches: DiscoveryBatchPayloadLike[],
): DiscoveryReconciliationResult {
  const designedDevices = snapshot.devices ?? [];
  const designedLinks = snapshot.links ?? [];

  const observedById = new Map<string, ObservedDeviceLike>();
  const rawObservedLinks: ObservedLinkLike[] = [];
  for (const batch of batches) {
    for (const device of batch.devices ?? []) {
      if (!observedById.has(device.id)) observedById.set(device.id, device);
    }
    for (const link of batch.links ?? []) rawObservedLinks.push(link);
  }
  const observedDevices = [...observedById.values()];

  const matchedDesignedIds = new Set<string>();
  const matchedObservedIds = new Set<string>();
  const observedToDesignedId = new Map<string, string>();
  const matchedDevices: MatchedDevicePair[] = [];

  const recordMatch = (
    designed: DesignedDeviceSnapshot,
    observed: ObservedDeviceLike,
    matchMethod: MatchMethod,
  ) => {
    matchedDesignedIds.add(designed.id);
    matchedObservedIds.add(observed.id);
    observedToDesignedId.set(observed.id, designed.id);
    matchedDevices.push({
      designed,
      observed,
      matchMethod,
      drift: detectDrift(designed, observed),
    });
  };

  // Pass 1: SERIAL
  const designedBySerial = new Map<string, DesignedDeviceSnapshot>();
  for (const device of designedDevices) {
    const key = normalizeSerial(device.serialNumber);
    if (key && !designedBySerial.has(key)) designedBySerial.set(key, device);
  }
  for (const observed of observedDevices) {
    if (matchedObservedIds.has(observed.id)) continue;
    const key = normalizeSerial(observed.serialNumber);
    const designed = key ? designedBySerial.get(key) : undefined;
    if (designed && !matchedDesignedIds.has(designed.id)) {
      recordMatch(designed, observed, "SERIAL");
    }
  }

  // Pass 2: IP
  const designedByIp = new Map<string, DesignedDeviceSnapshot>();
  for (const device of designedDevices) {
    const ip = device.managementIp?.trim();
    if (ip && !matchedDesignedIds.has(device.id) && !designedByIp.has(ip)) {
      designedByIp.set(ip, device);
    }
  }
  for (const observed of observedDevices) {
    if (matchedObservedIds.has(observed.id)) continue;
    const designed = designedByIp.get(observed.ip.trim());
    if (designed && !matchedDesignedIds.has(designed.id)) {
      recordMatch(designed, observed, "IP");
    }
  }

  // Pass 3: HOSTNAME (short lowercase name)
  const designedByHost = new Map<string, DesignedDeviceSnapshot>();
  for (const device of designedDevices) {
    const host = normalizeShortHostname(device.hostname);
    if (host && !matchedDesignedIds.has(device.id) && !designedByHost.has(host)) {
      designedByHost.set(host, device);
    }
  }
  for (const observed of observedDevices) {
    if (matchedObservedIds.has(observed.id)) continue;
    const host = normalizeShortHostname(observed.hostname);
    const designed = host ? designedByHost.get(host) : undefined;
    if (designed && !matchedDesignedIds.has(designed.id)) {
      recordMatch(designed, observed, "HOSTNAME");
    }
  }

  const missingDevices = designedDevices.filter((device) => !matchedDesignedIds.has(device.id));
  const shadowItDevices = observedDevices.filter((device) => !matchedObservedIds.has(device.id));

  const statusByDeviceId: Record<string, "MATCHED" | "MISSING"> = {};
  for (const device of designedDevices) {
    statusByDeviceId[device.id] = matchedDesignedIds.has(device.id) ? "MATCHED" : "MISSING";
  }

  // Link reconciliation (undirected device pairs)
  const portToDeviceId = new Map<string, string>();
  const deviceHostname = new Map<string, string>();
  for (const device of designedDevices) {
    deviceHostname.set(device.id, device.hostname);
    for (const port of device.ports ?? []) portToDeviceId.set(port.id, device.id);
  }
  for (const observed of observedDevices) {
    if (!deviceHostname.has(observed.id)) {
      deviceHostname.set(observed.id, observed.hostname ?? observed.ip);
    }
  }

  const designedLinkMap = new Map<string, ReconciledLinkPair>();
  for (const link of designedLinks) {
    const a = portToDeviceId.get(link.sourcePortId);
    const b = portToDeviceId.get(link.targetPortId);
    if (!a || !b || a === b) continue;
    const key = undirectedKey(a, b);
    if (!designedLinkMap.has(key)) {
      designedLinkMap.set(key, {
        key,
        sourceDeviceId: a,
        targetDeviceId: b,
        sourceHostname: deviceHostname.get(a) ?? a,
        targetHostname: deviceHostname.get(b) ?? b,
      });
    }
  }

  const observedLinkMap = new Map<string, ReconciledLinkPair>();
  for (const link of rawObservedLinks) {
    const a = observedToDesignedId.get(link.sourceDeviceId) ?? link.sourceDeviceId;
    const b = observedToDesignedId.get(link.targetDeviceId) ?? link.targetDeviceId;
    if (!a || !b || a === b) continue;
    const key = undirectedKey(a, b);
    if (!observedLinkMap.has(key)) {
      observedLinkMap.set(key, {
        key,
        sourceDeviceId: a,
        targetDeviceId: b,
        sourceHostname: deviceHostname.get(a) ?? a,
        targetHostname: deviceHostname.get(b) ?? b,
      });
    }
  }

  const matchedLinks: ReconciledLinkPair[] = [];
  const missingLinks: ReconciledLinkPair[] = [];
  const unexpectedLinks: ReconciledLinkPair[] = [];

  for (const [key, pair] of designedLinkMap.entries()) {
    if (observedLinkMap.has(key)) matchedLinks.push(pair);
    else missingLinks.push(pair);
  }
  for (const [key, pair] of observedLinkMap.entries()) {
    if (!designedLinkMap.has(key)) unexpectedLinks.push(pair);
  }

  const matchPct =
    designedDevices.length > 0
      ? Math.round((matchedDevices.length / designedDevices.length) * 100)
      : 0;

  return {
    matchedDevices,
    missingDevices,
    shadowItDevices,
    matchedLinks,
    missingLinks,
    unexpectedLinks,
    statusByDeviceId,
    summary: {
      designedDevices: designedDevices.length,
      observedDevices: observedDevices.length,
      matchedDevices: matchedDevices.length,
      missingDevices: missingDevices.length,
      shadowItDevices: shadowItDevices.length,
      matchPct,
      designedLinks: designedLinkMap.size,
      observedLinks: observedLinkMap.size,
      matchedLinks: matchedLinks.length,
      missingLinks: missingLinks.length,
      unexpectedLinks: unexpectedLinks.length,
    },
  };
}
