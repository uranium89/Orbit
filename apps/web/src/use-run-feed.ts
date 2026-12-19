import type { EvidenceDto, RunDto, RunEventDto, RunTransitionDto } from '@orbit/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';

import { api, ApiRequestError, errorMessage } from './api';

export type ConnectionState = 'connecting' | 'live' | 'reconnecting' | 'paused' | 'ended';

export interface RunFeedState {
  run: RunDto | null;
  events: RunEventDto[];
  evidence: EvidenceDto | null;
  transitions: RunTransitionDto[];
  connection: ConnectionState;
  lastUpdated: string | null;
  error: string | null;
  accessDenied: boolean;
}

const initialState: RunFeedState = {
  run: null,
  events: [],
  evidence: null,
  transitions: [],
  connection: 'connecting',
  lastUpdated: null,
  error: null,
  accessDenied: false,
};

const pollMs = 3_000;
const maxBackoffMs = 15_000;
const terminal = new Set(['MERGED', 'FAILED']);

async function optionalEvidence(runId: string): Promise<EvidenceDto | null> {
  try {
    return (await api.evidence(runId)).evidence;
  } catch (cause) {
    if (cause instanceof ApiRequestError && cause.status === 404) return null;
    throw cause;
  }
}

function mergeEvents(current: RunEventDto[], incoming: RunEventDto[]): RunEventDto[] {
  if (incoming.length === 0) return current;
  const bySequence = new Map(current.map((event) => [event.sequence, event]));
  for (const event of incoming) bySequence.set(event.sequence, event);
  return [...bySequence.values()].sort((left, right) => left.sequence - right.sequence);
}

/**
 * Incrementally follows one run: fetches only events after the last seen
 * sequence, backs off while the API is unreachable, keeps the last good state
 * on screen, and stops once the run is terminal or the user is not authorized.
 */
export function useRunFeed(runId: string): RunFeedState & { refresh: () => void } {
  const [state, setState] = useState<RunFeedState>(initialState);
  const lastSequence = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const failures = useRef(0);
  const disposed = useRef(false);
  const inFlight = useRef(false);
  const stopped = useRef(false);

  const clearTimer = useCallback(() => {
    if (timer.current !== null) {
      clearTimeout(timer.current);
      timer.current = null;
    }
  }, []);

  const load = useCallback(async (): Promise<void> => {
    if (inFlight.current || disposed.current || stopped.current) return;
    inFlight.current = true;
    try {
      const [runResult, evidence, transitions, eventResult] = await Promise.all([
        api.run(runId),
        optionalEvidence(runId),
        api.transitions(runId),
        api.events(runId, lastSequence.current),
      ]);
      if (disposed.current) return;
      failures.current = 0;
      const last = eventResult.events.at(-1);
      if (last) lastSequence.current = Math.max(lastSequence.current, last.sequence);
      stopped.current = terminal.has(runResult.run.status);
      setState((previous) => ({
        run: runResult.run,
        events: mergeEvents(previous.events, eventResult.events),
        evidence,
        transitions: transitions.transitions,
        connection: stopped.current ? 'ended' : 'live',
        lastUpdated: new Date().toISOString(),
        error: null,
        accessDenied: false,
      }));
    } catch (cause) {
      if (disposed.current) return;
      failures.current += 1;
      const status = cause instanceof ApiRequestError ? cause.status : 0;
      if (status === 401 || status === 404) {
        stopped.current = true;
        setState((previous) => ({
          ...previous,
          connection: 'paused',
          accessDenied: status === 404,
          error: status === 404 ? 'This run is not available to your account.' : errorMessage(cause),
        }));
        return;
      }
      setState((previous) => ({ ...previous, connection: 'reconnecting', error: errorMessage(cause) }));
    } finally {
      inFlight.current = false;
      if (!disposed.current && !stopped.current) {
        const wait = failures.current === 0 ? pollMs : Math.min(pollMs * 2 ** failures.current, maxBackoffMs);
        clearTimer();
        timer.current = setTimeout(() => void load(), wait);
      }
    }
  }, [clearTimer, runId]);

  useEffect(() => {
    disposed.current = false;
    stopped.current = false;
    lastSequence.current = 0;
    failures.current = 0;
    setState(initialState);
    void load();
    return () => {
      disposed.current = true;
      clearTimer();
    };
    // A new runId resets the feed; the loader is stable per run.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runId]);

  const refresh = useCallback(() => {
    clearTimer();
    failures.current = 0;
    stopped.current = false;
    void load();
  }, [clearTimer, load]);

  return { ...state, refresh };
}
