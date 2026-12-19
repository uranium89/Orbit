export const schemaSql = `
CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY,
  email text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sessions (
  id uuid PRIMARY KEY,
  token_hash text NOT NULL UNIQUE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions(user_id);
CREATE INDEX IF NOT EXISTS sessions_expiry_idx ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS projects (
  id uuid PRIMARY KEY,
  owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name text NOT NULL,
  repository_path text NOT NULL UNIQUE,
  default_branch text NOT NULL DEFAULT 'main',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS projects_owner_idx ON projects(owner_id, created_at DESC);

CREATE TABLE IF NOT EXISTS stories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title text NOT NULL,
  description text NOT NULL,
  acceptance_criteria text NOT NULL,
  refined_story text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS stories_project_idx ON stories(project_id, created_at DESC);

CREATE TABLE IF NOT EXISTS runs (
  id uuid PRIMARY KEY,
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  story_id uuid NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
  status text NOT NULL CHECK (status IN ('QUEUED','RUNNING','TESTING','AWAITING_APPROVAL','MERGING','MERGED','FAILED')),
  idempotency_key text NOT NULL,
  attempt integer NOT NULL DEFAULT 0,
  max_attempts integer NOT NULL DEFAULT 2,
  lease_owner text,
  lease_until timestamptz,
  branch_name text NOT NULL,
  commit_sha text,
  approved_commit_sha text,
  merged_commit_sha text,
  review_status text NOT NULL DEFAULT 'pending' CHECK (review_status IN ('pending','approved','rejected')),
  reviewer text NOT NULL DEFAULT 'orbit-independent-reviewer-v1',
  review_summary text NOT NULL DEFAULT '',
  approved_by uuid REFERENCES users(id),
  approved_at timestamptz,
  error text,
  next_event_sequence integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(project_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS runs_project_idx ON runs(project_id, created_at DESC);
CREATE INDEX IF NOT EXISTS runs_queue_idx ON runs(status, lease_until, created_at);

CREATE TABLE IF NOT EXISTS run_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  run_id uuid NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  sequence integer NOT NULL,
  type text NOT NULL,
  payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(run_id, sequence)
);
CREATE INDEX IF NOT EXISTS run_events_replay_idx ON run_events(run_id, sequence);

CREATE TABLE IF NOT EXISTS quality_gates (
  run_id uuid NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  id text NOT NULL,
  status text NOT NULL CHECK (status IN ('pending','passed','failed')),
  output text NOT NULL DEFAULT '',
  PRIMARY KEY(run_id, id)
);

CREATE TABLE IF NOT EXISTS run_evidence (
  run_id uuid PRIMARY KEY REFERENCES runs(id) ON DELETE CASCADE,
  diff text NOT NULL,
  diff_stat text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
`;
