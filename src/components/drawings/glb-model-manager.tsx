"use client";

import { Box, Download, Save, Upload } from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

interface BuildingOption {
  id: string;
  label: string;
  floors: Array<{ id: string; code: string; name: string }>;
}

interface NodeMapping {
  id: string;
  sceneNodeName: string;
  semanticType: "BUILDING" | "FLOOR" | "WALL" | "ROOM" | "ROOF" | "STAIR" | "OTHER";
  floorId: string | null;
}

interface GlbModel {
  id: string;
  buildingId: string;
  name: string;
  status: string;
  metadataJson: { meshCount?: number; nodeCount?: number; byteLength?: number } | null;
  createdAt: string;
  nodeMappings: NodeMapping[];
}

export function GlbModelManager({
  buildings,
}: Readonly<{ buildings: BuildingOption[] }>) {
  const [buildingId, setBuildingId] = useState(buildings[0]?.id ?? "");
  const [name, setName] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [models, setModels] = useState<GlbModel[]>([]);
  const [draftFloors, setDraftFloors] = useState<Record<string, Record<string, string>>>({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const activeBuilding = buildings.find((item) => item.id === buildingId);

  useEffect(() => {
    if (!buildingId) return;
    const controller = new AbortController();
    fetch(`/api/buildings/${encodeURIComponent(buildingId)}/models-3d`, {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (response) => {
        const body = (await response.json().catch(() => null)) as { data?: GlbModel[] } | null;
        if (response.ok && Array.isArray(body?.data)) {
          setModels(body.data);
          const nextDrafts: Record<string, Record<string, string>> = {};
          for (const model of body.data) {
            nextDrafts[model.id] = Object.fromEntries(
              model.nodeMappings.map((m) => [m.sceneNodeName, m.floorId ?? ""]),
            );
          }
          setDraftFloors(nextDrafts);
        }
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [buildingId, reloadKey]);

  async function upload(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!buildingId || !file || !name.trim()) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const formData = new FormData();
      formData.set("name", name.trim());
      formData.set("file", file);
      const response = await fetch(`/api/buildings/${encodeURIComponent(buildingId)}/models-3d`, {
        method: "POST",
        body: formData,
      });
      const body = (await response.json().catch(() => null)) as {
        errors?: { message?: string }[];
      } | null;
      if (!response.ok) {
        throw new Error(body?.errors?.[0]?.message ?? "Upload failed.");
      }
      setName("");
      setFile(null);
      setMessage("Uploaded 3D .glb model and auto-mapped floor nodes.");
      setReloadKey((k) => k + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Upload failed.");
    } finally {
      setBusy(false);
    }
  }

  async function saveMappings(model: GlbModel) {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const map = draftFloors[model.id] ?? {};
      const mappings = model.nodeMappings.map((m) => ({
        sceneNodeName: m.sceneNodeName,
        semanticType: map[m.sceneNodeName] ? "FLOOR" : m.semanticType === "FLOOR" ? "BUILDING" : m.semanticType,
        floorId: map[m.sceneNodeName] || null,
      }));
      const response = await fetch(
        `/api/buildings/${encodeURIComponent(model.buildingId)}/models-3d/${encodeURIComponent(model.id)}/mappings`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ mappings }),
        },
      );
      const body = (await response.json().catch(() => null)) as {
        errors?: { message?: string }[];
      } | null;
      if (!response.ok) {
        throw new Error(body?.errors?.[0]?.message ?? "Could not save mappings.");
      }
      setMessage(`Saved floor node mappings for ${model.name}.`);
      setReloadKey((k) => k + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save mappings.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Box className="text-[#59cbe8]" size={18} />
          3D Building Models (.glb) &amp; Floor Node Mapping
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-5">
        <form className="grid gap-3 md:grid-cols-4" onSubmit={upload}>
          <select
            className="rounded-lg border border-input bg-background px-3 py-2 text-sm"
            onChange={(event) => setBuildingId(event.target.value)}
            value={buildingId}
          >
            {buildings.map((building) => (
              <option key={building.id} value={building.id}>
                {building.label}
              </option>
            ))}
          </select>
          <input
            className="rounded-lg border border-input bg-background px-3 py-2 text-sm"
            maxLength={120}
            onChange={(event) => setName(event.target.value)}
            placeholder="Model name (e.g. Main Tower BIM)"
            required
            value={name}
          />
          <input
            accept=".glb,model/gltf-binary"
            className="rounded-lg border border-input bg-background px-3 py-2 text-sm"
            onChange={(event) => setFile(event.target.files?.[0] ?? null)}
            required
            type="file"
          />
          <Button disabled={busy || !buildingId} type="submit">
            <Upload size={15} /> {busy ? "Uploading…" : "Upload .glb"}
          </Button>
        </form>

        {error && (
          <p className="rounded-lg border border-rose-400/35 bg-rose-500/12 px-3 py-2 text-sm text-rose-300">
            {error}
          </p>
        )}
        {message && (
          <p className="rounded-lg border border-emerald-400/35 bg-emerald-500/12 px-3 py-2 text-sm text-emerald-300">
            {message}
          </p>
        )}

        {models.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No .glb 3D models uploaded for this building yet. Upload a glTF 2.0 binary (≤ 50 MB) to enable floor node isolation.
          </p>
        ) : (
          <div className="space-y-4">
            {models.map((model) => (
              <div className="space-y-3 rounded-xl border border-border bg-secondary/20 p-4" key={model.id}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-semibold text-foreground">{model.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {model.metadataJson?.nodeCount ?? model.nodeMappings.length} nodes ·{" "}
                      {model.metadataJson?.meshCount ?? 0} meshes ·{" "}
                      {((model.metadataJson?.byteLength ?? 0) / 1024).toFixed(1)} KB
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <a
                      className="inline-flex items-center gap-1 rounded-md border border-border px-2.5 py-1 text-xs hover:bg-secondary"
                      href={`/api/buildings/${encodeURIComponent(model.buildingId)}/models-3d/${encodeURIComponent(model.id)}/asset`}
                    >
                      <Download size={13} /> Download .glb
                    </a>
                    <Button disabled={busy} onClick={() => void saveMappings(model)} size="sm" type="button">
                      <Save size={13} /> Save mappings
                    </Button>
                  </div>
                </div>
                {model.nodeMappings.length > 0 && (
                  <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {model.nodeMappings.map((mapping) => (
                      <label className="flex items-center justify-between gap-2 rounded border border-border/70 bg-background/60 px-2.5 py-1.5 text-xs" key={mapping.sceneNodeName}>
                        <span className="truncate font-mono">{mapping.sceneNodeName}</span>
                        <select
                          className="rounded border border-input bg-background px-1.5 py-0.5 text-xs"
                          onChange={(event) => {
                            const nextVal = event.target.value;
                            setDraftFloors((current) => ({
                              ...current,
                              [model.id]: {
                                ...(current[model.id] ?? {}),
                                [mapping.sceneNodeName]: nextVal,
                              },
                            }));
                          }}
                          value={draftFloors[model.id]?.[mapping.sceneNodeName] ?? ""}
                        >
                          <option value="">Structure / Shared</option>
                          {(activeBuilding?.floors ?? []).map((floor) => (
                            <option key={floor.id} value={floor.id}>
                              {floor.code}
                            </option>
                          ))}
                        </select>
                      </label>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
