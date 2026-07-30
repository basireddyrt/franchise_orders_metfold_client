'use client';

import { useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import api from '@/lib/axios';

// A MYOB sweep pulls tens of thousands of rows and runs for minutes — far longer
// than the reverse proxy in front of the API will hold a connection open, which
// is why waiting on the POST only ever collected a 504. The API instead starts
// the sweep in the background (202) and we poll it to completion.
const POLL_EVERY_MS = 4000;
const POLL_GIVE_UP_MS = 30 * 60 * 1000;

interface SyncStatus {
  status: 'idle' | 'running' | 'completed' | 'failed';
  error?: string;
  result?: Record<string, any> | null;
  finishedAt?: string | null;
}

interface Options {
  /** API base for the resource, e.g. '/admin/myob-sync-prices'. */
  basePath: string;
  /** Toast text on success, built from whatever the job recorded as its result. */
  successMessage: (result: Record<string, any>) => string;
  /** Refresh the table once the sweep lands. */
  onCompleted: () => void;
}

export function useMyobSync({ basePath, successMessage, onCompleted }: Options) {
  const [syncing, setSyncing] = useState(false);
  // When the last run of this job finished successfully (from the job doc's
  // finishedAt) — lets callers show "last synced" instead of just a button.
  const [lastCompletedAt, setLastCompletedAt] = useState<string | null>(null);
  // Poll loops outlive renders; this lets unmount stop them instead of leaving a
  // timer firing toasts into a dead page.
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);

  const poll = async () => {
    const deadline = Date.now() + POLL_GIVE_UP_MS;
    while (alive.current && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, POLL_EVERY_MS));
      if (!alive.current) return;

      let status: SyncStatus | undefined;
      try {
        const { data } = await api.get(`${basePath}/sync/status`);
        status = data.data;
      } catch {
        continue; // one failed poll shouldn't abandon a running sweep
      }

      if (status?.status === 'completed') {
        setLastCompletedAt(status.finishedAt || new Date().toISOString());
        toast.success(successMessage(status.result || {}));
        onCompleted();
        return;
      }
      if (status?.status === 'failed') {
        toast.error(status.error || 'Sync failed');
        return;
      }
    }
    if (alive.current) toast.error('Sync is taking unusually long — check the server logs.');
  };

  const startSync = async () => {
    setSyncing(true);
    try {
      await api.post(`${basePath}/sync`);
      toast.success('Sync started — pulling from MYOB…');
      await poll();
    } catch (err: any) {
      // 409: a sweep is already in flight. Follow it rather than starting a
      // second one, which would burn another Acumatica login slot.
      if (err.response?.status === 409) {
        toast('A sync is already running — waiting for it to finish…');
        await poll();
      } else {
        toast.error(err.response?.data?.message || 'Sync failed');
      }
    } finally {
      if (alive.current) setSyncing(false);
    }
  };

  // The sweep outlives the page. If one is already running (another admin
  // started it, or this tab reloaded), pick the spinner back up rather than
  // showing an idle button over a running sync.
  useEffect(() => {
    (async () => {
      try {
        const { data } = await api.get(`${basePath}/sync/status`);
        if (!alive.current) return;
        if (data.data?.status === 'completed' && data.data?.finishedAt) {
          setLastCompletedAt(data.data.finishedAt);
        }
        if (data.data?.status === 'running') {
          setSyncing(true);
          await poll();
          if (alive.current) setSyncing(false);
        }
      } catch {
        // Status on mount is best-effort.
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [basePath]);

  return { syncing, startSync, lastCompletedAt };
}
