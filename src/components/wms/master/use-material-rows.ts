"use client";

import { useEffect, useState } from "react";
import { garageApi } from "@/lib/api-client";
import type { WmsProductRow } from "@/lib/wms-types";
import { errorText } from "./master-shared";

export function openMaterialEntry() {
  const key = crypto.randomUUID();
  history.replaceState({ materialList: key }, "");
  history.pushState({ materialDrawer: key }, "");
  return key;
}

export function useMaterialRows(archived: boolean) {
  const [rows, setRows] = useState<WmsProductRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  function load() {
    setLoading(true);
    setRevision((v) => v + 1);
  }
  useEffect(() => {
    const request = new AbortController();
    const timer = window.setTimeout(() => request.abort(), 30000);
    let alive = true;
    void garageApi.get<WmsProductRow[]>(`/api/wms/products?warehouse=all${archived ? "&archived=1" : ""}`, {
      cache: "no-store", signal: request.signal,
    }).then((result) => {
      if (!alive) return;
      if (!Array.isArray(result)) throw new Error("Daftar bahan belum tersedia.");
      setRows(result);
      setLoadError(null);
    }).catch((e) => {
      if (alive) setLoadError(request.signal.aborted ? "Waktu memuat bahan habis." : errorText(e, "Gagal memuat bahan."));
    }).finally(() => {
      window.clearTimeout(timer);
      if (alive) setLoading(false);
    });
    return () => { alive = false; window.clearTimeout(timer); request.abort(); };
  }, [archived, revision]);

  return { rows, loadError, loading, setLoading, load };
}
