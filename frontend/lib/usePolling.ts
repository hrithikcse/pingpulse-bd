"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError } from "./api";

/** Fired when a monitor flips, so pages refresh now instead of at their next poll. */
export const STATUS_CHANGED_EVENT = "pingpulse:status-changed";

export function usePolling<T>(fetcher: () => Promise<T>, intervalMs: number, key: string = "") {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(true);
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;

  const refresh = useCallback(async () => {
    try {
      const next = await fetcherRef.current();
      setData(next);
      setError(null);
    } catch (e) {
      setError(e instanceof ApiError ? e : new ApiError(0, String(e)));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    setLoading(true);
    void refresh();
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, intervalMs);
    const onStatusChanged = () => void refresh();
    window.addEventListener(STATUS_CHANGED_EVENT, onStatusChanged);
    return () => {
      window.clearInterval(id);
      window.removeEventListener(STATUS_CHANGED_EVENT, onStatusChanged);
    };
  }, [refresh, intervalMs, key]);

  return { data, error, loading, refresh, setData };
}
