-- The base commit the agent diff was computed against. Merge re-checks it against
-- the live default branch head, so an approval cannot be replayed onto newer main.
ALTER TABLE runs ADD COLUMN IF NOT EXISTS base_commit_sha text;
