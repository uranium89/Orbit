-- Append-only audit of every run status change. Written in the same transaction
-- as the compare-and-swap update on runs.status, so history cannot disagree with
-- the current state.
CREATE TABLE IF NOT EXISTS run_transitions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  run_id uuid NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  from_status text CHECK (from_status IS NULL OR from_status IN ('QUEUED','RUNNING','TESTING','AWAITING_APPROVAL','MERGING','MERGED','FAILED')),
  to_status text NOT NULL CHECK (to_status IN ('QUEUED','RUNNING','TESTING','AWAITING_APPROVAL','MERGING','MERGED','FAILED')),
  cause text NOT NULL,
  actor_type text NOT NULL CHECK (actor_type IN ('user','worker','system')),
  actor_id text NOT NULL,
  attempt integer NOT NULL DEFAULT 0,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS run_transitions_run_idx ON run_transitions(run_id, id);
