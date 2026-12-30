"use client";

import { geoNaturalEarth1, geoPath } from "d3-geo";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { feature } from "topojson-client";
import type { GeometryCollection, Topology } from "topojson-specification";

import type { GeoLocation, UnresolvedSource } from "@/server/soc/geoipService";

import { useApi } from "./hooks";
import { EmptyState, ErrorBanner, Panel, Unavailable } from "./ui";

type World = Topology<{ countries: GeometryCollection }>;
type Attacker = GeoLocation & { count: number };

const WIDTH = 960;
const HEIGHT = 480;

export function GeoMap() {
  const { data, error } = useApi<{
    available: boolean;
    message?: string;
    locations: Attacker[];
    unresolvedSources?: UnresolvedSource[];
  }>("/api/soc/geoip", 300_000);
  const [world, setWorld] = useState<World | null>(null);
  const [atlasError, setAtlasError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/data/countries-110m.json", { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("missing");
        setWorld((await response.json()) as World);
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setAtlasError("The bundled world map could not be loaded.");
      });
    return () => controller.abort();
  }, []);

  const map = useMemo(() => {
    if (!world) return null;
    const countries = feature(world, world.objects.countries);
    const projection = geoNaturalEarth1().fitSize([WIDTH, HEIGHT], {
      type: "Sphere",
    });
    const path = geoPath(projection);
    return { projection, shapes: countries.features.map((f) => path(f) ?? "") };
  }, [world]);

  const locations = data?.locations ?? [];
  const unresolvedSources = data?.unresolvedSources ?? [];
  const max = Math.max(1, ...locations.map((l) => l.count));

  return (
    <Panel
      description="Top public source IPs, last 7 days"
      title="Attack origins"
    >
      <ErrorBanner message={error ?? atlasError} />
      {data && !data.available && <Unavailable message={data.message} />}
      {data?.available && locations.length === 0 && unresolvedSources.length === 0 && (
        <EmptyState
          hint="Private and LAN addresses have no geographic location."
          title="No public source addresses to plot"
        />
      )}
      {data?.available && locations.length === 0 && unresolvedSources.length > 0 && (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">
            Top public source IPs detected (GeoIP lookup unavailable or disabled):
          </p>
          <ul className="grid gap-x-6 gap-y-1.5 text-sm sm:grid-cols-2">
            {unresolvedSources.slice(0, 10).map((s) => (
              <li className="flex justify-between gap-3" key={s.ip}>
                <Link
                  className="truncate font-mono text-xs text-[#59cbe8] hover:underline"
                  href={`/soc/logs?search=${encodeURIComponent(s.ip)}`}
                >
                  {s.ip}
                </Link>
                <span className="font-semibold tabular-nums">
                  {s.count.toLocaleString()}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {map && locations.length > 0 && (
        <>
          <svg
            aria-label="World map of alert source locations"
            className="w-full"
            role="img"
            viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
          >
            {map.shapes.map((d, index) => (
              <path
                d={d}
                fill="var(--muted)"
                key={index}
                stroke="var(--border)"
                strokeWidth={0.5}
              />
            ))}
            {locations.map((location) => {
              const point = map.projection([
                location.longitude,
                location.latitude,
              ]);
              if (!point) return null;
              return (
                <circle
                  cx={point[0]}
                  cy={point[1]}
                  fill="#f43f5e"
                  fillOpacity={0.7}
                  key={location.ip}
                  r={4 + 10 * Math.sqrt(location.count / max)}
                  stroke="var(--card)"
                  strokeWidth={2}
                >
                  <title>{`${location.ip} · ${[location.city, location.country].filter(Boolean).join(", ")} · ${location.count} alerts`}</title>
                </circle>
              );
            })}
          </svg>
          <ul className="mt-3 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
            {locations.slice(0, 10).map((l) => (
              <li className="flex justify-between gap-3" key={l.ip}>
                <span className="truncate">
                  <Link
                    className="font-mono text-xs text-[#59cbe8] hover:underline"
                    href={`/soc/logs?search=${encodeURIComponent(l.ip)}`}
                  >
                    {l.ip}
                  </Link>{" "}
                  <span className="text-muted-foreground">{l.country}</span>
                </span>
                <span className="font-semibold tabular-nums">
                  {l.count.toLocaleString()}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </Panel>
  );
}
