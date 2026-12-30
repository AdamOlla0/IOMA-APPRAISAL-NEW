import { useCallback, useEffect, useState } from 'react';
import { get } from './api';
import type { Appraisal } from '../types';

export function useAppraisals() {
  const [map, setMap] = useState<Record<string, Appraisal>>({});
  const [loading, setLoading] = useState(true);
  const reload = useCallback(async () => {
    try { setMap(await get('/api/appraisals')); } catch { /* keep previous */ } finally { setLoading(false); }
  }, []);
  useEffect(() => { void reload(); }, [reload]);
  return { map, list: Object.values(map), loading, reload };
}

export function useFetch<T>(path: string | null, deps: any[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(!!path);
  const [error, setError] = useState('');
  const reload = useCallback(async () => {
    if (!path) return;
    setLoading(true);
    try { setData(await get<T>(path)); setError(''); } catch (e: any) { setError(e?.message || 'Failed to load'); } finally { setLoading(false); }
  }, [path]);
  useEffect(() => { void reload(); }, [reload, ...deps]);
  return { data, loading, error, reload, setData };
}
