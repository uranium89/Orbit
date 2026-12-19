import { readdir, readFile } from 'node:fs/promises';
import { canMerge, type QualityGate } from '@orbit/core';
import type { RunStatus, StoryDto } from '@orbit/contracts';
import { Pool, type PoolClient, type QueryResultRow } from 'pg';

import { claimedRunDto, eventDto, gateDto, projectDto, runDto, storyDto, userDto, type ClaimedRun, type EvidenceRecord, type ProjectRecord, type RunRecord, type UserRecord } from './records.ts';
import type { RunEventDto, StoryDto as PublicStoryDto } from '@orbit/contracts';

export class OrbitStore {
  readonly pool: Pool;

  constructor(databaseUrl: string) {
    this.pool = new Pool({ connectionString: databaseUrl, max: 10, idleTimeoutMillis: 10_000 });
  }

  async close(): Promise<void> {
    await this.pool.end();
  }

  async ping(): Promise<void> {
    await this.pool.query('SELECT 1');
  }

  async migrate(): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query('SELECT pg_advisory_lock(724196)');
      await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
        name text PRIMARY KEY,
        applied_at timestamptz NOT NULL DEFAULT now()
      )`);
      const migrationsDirectory = new URL('../migrations/', import.meta.url);
      const names = (await readdir(migrationsDirectory)).filter((name) => name.endsWith('.sql')).sort();
      for (const name of names) {
        const applied = await client.query('SELECT 1 FROM schema_migrations WHERE name = $1', [name]);
        if (applied.rows[0]) continue;
        const sql = await readFile(new URL(name, migrationsDirectory), 'utf8');
        await client.query('BEGIN');
        try {
          await client.query(sql);
          await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [name]);
          await client.query('COMMIT');
        } catch (error) {
          await client.query('ROLLBACK');
          throw error;
        }
      }
    } finally {
      await client.query('SELECT pg_advisory_unlock(724196)').catch(() => undefined);
      client.release();
    }
  }

  async ensureUser(email: string, passwordHash: string): Promise<UserRecord> {
    const result = await this.pool.query(
      `INSERT INTO users (id, email, password_hash) VALUES (gen_random_uuid(), $1, $2)
       ON CONFLICT (email) DO UPDATE SET email = EXCLUDED.email RETURNING *`,
      [email, passwordHash],
    );
    return userDto(result.rows[0]!);
  }

  async findUserByEmail(email: string): Promise<UserRecord | null> {
    const result = await this.pool.query('SELECT * FROM users WHERE lower(email) = lower($1)', [email]);
    return result.rows[0] ? userDto(result.rows[0]) : null;
  }

  async createSession(tokenHash: string, userId: string, expiresAt: Date): Promise<void> {
    await this.pool.query(
      'INSERT INTO sessions (id, token_hash, user_id, expires_at) VALUES (gen_random_uuid(), $1, $2, $3)',
      [tokenHash, userId, expiresAt],
    );
  }

  async findSessionUser(tokenHash: string): Promise<UserRecord | null> {
    const result = await this.pool.query(
      `SELECT users.* FROM sessions JOIN users ON users.id = sessions.user_id
       WHERE sessions.token_hash = $1 AND sessions.expires_at > now()`,
      [tokenHash],
    );
    return result.rows[0] ? userDto(result.rows[0]) : null;
  }

  async deleteSession(tokenHash: string): Promise<void> {
    await this.pool.query('DELETE FROM sessions WHERE token_hash = $1', [tokenHash]);
  }

  async deleteExpiredSessions(): Promise<void> {
    await this.pool.query('DELETE FROM sessions WHERE expires_at <= now()');
  }

  async createProject(id: string, ownerId: string, name: string, repositoryPath: string): Promise<ProjectRecord> {
    return this.transaction(async (client) => {
      const result = await client.query(
        'INSERT INTO projects (id, owner_id, name, repository_path) VALUES ($1, $2, $3, $4) RETURNING *',
        [id, ownerId, name, repositoryPath],
      );
      await client.query(
        "INSERT INTO project_members (project_id, user_id, role) VALUES ($1, $2, 'owner')",
        [id, ownerId],
      );
      return projectDto(result.rows[0]!);
    });
  }

  async listProjects(userId: string): Promise<ProjectRecord[]> {
    const result = await this.pool.query(
      `SELECT projects.* FROM projects
       JOIN project_members ON project_members.project_id = projects.id
       WHERE project_members.user_id = $1 ORDER BY projects.created_at DESC LIMIT 200`,
      [userId],
    );
    return result.rows.map(projectDto);
  }

  async getProject(projectId: string, userId: string): Promise<ProjectRecord | null> {
    const result = await this.pool.query(
      `SELECT projects.* FROM projects
       JOIN project_members ON project_members.project_id = projects.id
       WHERE projects.id = $1 AND project_members.user_id = $2`,
      [projectId, userId],
    );
    return result.rows[0] ? projectDto(result.rows[0]) : null;
  }

  async addProjectMember(projectId: string, userId: string, role: 'owner' | 'member' = 'member'): Promise<void> {
    await this.pool.query(
      `INSERT INTO project_members (project_id, user_id, role) VALUES ($1, $2, $3)
       ON CONFLICT (project_id, user_id) DO UPDATE SET role = EXCLUDED.role`,
      [projectId, userId, role],
    );
  }

  async createStory(projectId: string, input: { title: string; description: string; acceptanceCriteria: string }): Promise<PublicStoryDto> {
    const refinedStory = `${input.title}\n\n${input.description}\n\nAcceptance criteria\n${input.acceptanceCriteria}`;
    const result = await this.pool.query(
      `INSERT INTO stories (project_id, title, description, acceptance_criteria, refined_story)
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [projectId, input.title, input.description, input.acceptanceCriteria, refinedStory],
    );
    return storyDto(result.rows[0]!);
  }

  async listStories(projectId: string): Promise<PublicStoryDto[]> {
    const result = await this.pool.query('SELECT * FROM stories WHERE project_id = $1 ORDER BY created_at DESC LIMIT 200', [projectId]);
    return result.rows.map(storyDto);
  }

  async getStory(storyId: string, userId: string): Promise<PublicStoryDto | null> {
    const result = await this.pool.query(
      `SELECT stories.* FROM stories
       JOIN project_members ON project_members.project_id = stories.project_id
       WHERE stories.id = $1 AND project_members.user_id = $2`,
      [storyId, userId],
    );
    return result.rows[0] ? storyDto(result.rows[0]) : null;
  }

  /** Resolves a story through both its path project and membership, so an id swap across projects is a miss. */
  async getProjectStory(projectId: string, storyId: string, userId: string): Promise<PublicStoryDto | null> {
    const result = await this.pool.query(
      `SELECT stories.* FROM stories
       JOIN project_members ON project_members.project_id = stories.project_id
       WHERE stories.id = $1 AND stories.project_id = $2 AND project_members.user_id = $3`,
      [storyId, projectId, userId],
    );
    return result.rows[0] ? storyDto(result.rows[0]) : null;
  }

  async createRun(input: { id: string; projectId: string; storyId: string; idempotencyKey: string }): Promise<{ run: RunRecord; created: boolean }> {
    const branchName = `run/${input.id}`;
    const inserted = await this.pool.query(
      `INSERT INTO runs (id, project_id, story_id, status, idempotency_key, branch_name)
       VALUES ($1, $2, $3, 'QUEUED', $4, $5)
       ON CONFLICT (project_id, idempotency_key) DO NOTHING RETURNING *`,
      [input.id, input.projectId, input.storyId, input.idempotencyKey, branchName],
    );
    if (inserted.rows[0]) return { run: runDto(inserted.rows[0]), created: true };
    const existing = await this.pool.query(
      'SELECT * FROM runs WHERE project_id = $1 AND idempotency_key = $2',
      [input.projectId, input.idempotencyKey],
    );
    if (!existing.rows[0]) throw new Error('RUN_IDEMPOTENCY_CONFLICT');
    const run = runDto(existing.rows[0]);
    if (run.storyId !== input.storyId) throw new Error('RUN_IDEMPOTENCY_CONFLICT');
    return { run, created: false };
  }

  async listRuns(projectId: string): Promise<RunRecord[]> {
    const result = await this.pool.query('SELECT * FROM runs WHERE project_id = $1 ORDER BY created_at DESC LIMIT 200', [projectId]);
    return result.rows.map(runDto);
  }

  async getRun(runId: string, userId?: string): Promise<RunRecord | null> {
    const result = userId
      ? await this.pool.query(
          `SELECT runs.* FROM runs
           JOIN project_members ON project_members.project_id = runs.project_id
           WHERE runs.id = $1 AND project_members.user_id = $2`,
          [runId, userId],
        )
      : await this.pool.query('SELECT * FROM runs WHERE id = $1', [runId]);
    return result.rows[0] ? runDto(result.rows[0]) : null;
  }

  async appendEvent(runId: string, type: string, payload: Record<string, unknown>): Promise<RunEventDto> {
    const result = await this.pool.query(
      `WITH sequence AS (
         UPDATE runs SET next_event_sequence = next_event_sequence + 1, updated_at = now()
         WHERE id = $1 RETURNING next_event_sequence
       )
       INSERT INTO run_events (run_id, sequence, type, payload)
       SELECT $1, sequence.next_event_sequence, $2, $3::jsonb FROM sequence RETURNING *`,
      [runId, type, JSON.stringify(payload)],
    );
    if (!result.rows[0]) throw new Error('RUN_NOT_FOUND');
    return eventDto(result.rows[0]);
  }

  async listEvents(runId: string, after = 0, limit = 500): Promise<RunEventDto[]> {
    const result = await this.pool.query(
      'SELECT * FROM run_events WHERE run_id = $1 AND sequence > $2 ORDER BY sequence LIMIT $3',
      [runId, after, Math.min(Math.max(limit, 1), 500)],
    );
    return result.rows.map(eventDto);
  }

  async getEvidence(runId: string): Promise<EvidenceRecord | null> {
    const run = await this.getRun(runId);
    if (!run) return null;
    const [gates, evidence] = await Promise.all([
      this.pool.query('SELECT * FROM quality_gates WHERE run_id = $1 ORDER BY id', [runId]),
      this.pool.query('SELECT * FROM run_evidence WHERE run_id = $1', [runId]),
    ]);
    return {
      run,
      gates: gates.rows.map(gateDto),
      review: { reviewer: run.reviewer, status: run.reviewStatus, summary: run.reviewSummary },
      diff: evidence.rows[0] ? String(evidence.rows[0].diff) : '',
      diffStat: evidence.rows[0] ? String(evidence.rows[0].diff_stat) : '',
    };
  }

  async claimRun(workerId: string, leaseSeconds = 120): Promise<ClaimedRun | null> {
    const result = await this.pool.query(
      `WITH candidate AS (
         SELECT id FROM runs
         WHERE (status = 'QUEUED' OR (status IN ('RUNNING','TESTING') AND lease_until < now()))
           AND attempt < max_attempts
         ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1
       ), claimed AS (
         UPDATE runs SET status = 'RUNNING', attempt = attempt + 1, lease_owner = $1,
           lease_until = now() + make_interval(secs => $2), error = NULL, updated_at = now()
         WHERE id IN (SELECT id FROM candidate) RETURNING *
       )
       SELECT claimed.*, projects.repository_path, projects.default_branch,
         stories.title AS story_title, stories.refined_story
       FROM claimed JOIN projects ON projects.id = claimed.project_id
       JOIN stories ON stories.id = claimed.story_id`,
      [workerId, leaseSeconds],
    );
    return result.rows[0] ? claimedRunDto(result.rows[0]) : null;
  }

  async renewLease(runId: string, workerId: string, leaseSeconds = 120): Promise<void> {
    await this.pool.query(
      `UPDATE runs SET lease_until = now() + make_interval(secs => $3), updated_at = now()
       WHERE id = $1 AND lease_owner = $2 AND status IN ('RUNNING','TESTING')`,
      [runId, workerId, leaseSeconds],
    );
  }

  async setTesting(runId: string, workerId: string): Promise<void> {
    const result = await this.pool.query(
      `UPDATE runs SET status = 'TESTING', updated_at = now()
       WHERE id = $1 AND lease_owner = $2 AND status = 'RUNNING' RETURNING id`,
      [runId, workerId],
    );
    if (!result.rows[0]) throw new Error('RUN_LEASE_LOST');
  }

  async retryRun(runId: string, workerId: string, error: string): Promise<'QUEUED' | 'FAILED'> {
    const result = await this.pool.query(
      `UPDATE runs SET status = CASE WHEN attempt < max_attempts THEN 'QUEUED' ELSE 'FAILED' END,
         error = $3, lease_owner = NULL, lease_until = NULL, updated_at = now()
       WHERE id = $1 AND lease_owner = $2 RETURNING status`,
      [runId, workerId, error.slice(0, 2_000)],
    );
    if (!result.rows[0]) throw new Error('RUN_LEASE_LOST');
    return result.rows[0].status as 'QUEUED' | 'FAILED';
  }

  async completeRun(input: {
    runId: string;
    workerId: string;
    commitSha: string;
    gates: (QualityGate & { output?: string })[];
    reviewStatus: 'approved' | 'rejected';
    reviewSummary: string;
    diff: string;
    diffStat: string;
  }): Promise<void> {
    await this.transaction(async (client) => {
      const updated = await client.query(
        `UPDATE runs SET status = CASE WHEN $4 = 'approved' THEN 'AWAITING_APPROVAL' ELSE 'FAILED' END,
           commit_sha = $3, review_status = $4, error = CASE WHEN $4 = 'approved' THEN NULL ELSE $5 END,
           review_summary = $5, lease_owner = NULL, lease_until = NULL, updated_at = now()
         WHERE id = $1 AND lease_owner = $2 AND status = 'TESTING' RETURNING id`,
        [input.runId, input.workerId, input.commitSha, input.reviewStatus, input.reviewSummary],
      );
      if (!updated.rows[0]) throw new Error('RUN_LEASE_LOST');
      await client.query('DELETE FROM quality_gates WHERE run_id = $1', [input.runId]);
      for (const gate of input.gates) {
        await client.query(
          'INSERT INTO quality_gates (run_id, id, status, output) VALUES ($1, $2, $3, $4)',
          [input.runId, gate.id, gate.status, 'output' in gate ? String(gate.output).slice(0, 100_000) : ''],
        );
      }
      await client.query(
        `INSERT INTO run_evidence (run_id, diff, diff_stat) VALUES ($1, $2, $3)
         ON CONFLICT (run_id) DO UPDATE SET diff = EXCLUDED.diff, diff_stat = EXCLUDED.diff_stat`,
        [input.runId, input.diff.slice(0, 1_000_000), input.diffStat.slice(0, 100_000)],
      );
    });
  }

  async recordApproval(runId: string, userId: string, commitSha: string): Promise<RunRecord> {
    return this.transaction(async (client) => {
      const result = await client.query(
        `SELECT runs.* FROM runs
         JOIN project_members ON project_members.project_id = runs.project_id
         WHERE runs.id = $1 AND project_members.user_id = $2 FOR UPDATE OF runs`,
        [runId, userId],
      );
      if (!result.rows[0]) throw new Error('RUN_NOT_FOUND');
      const run = runDto(result.rows[0]);
      if (run.status !== 'AWAITING_APPROVAL' || run.commitSha !== commitSha) throw new Error('STALE_APPROVAL');
      await client.query(
        `UPDATE runs SET approved_by = $2, approved_at = now(), approved_commit_sha = $3, updated_at = now()
         WHERE id = $1`,
        [runId, userId, commitSha],
      );
      return { ...run, humanApproval: { userId, approvedAt: new Date().toISOString() }, approvedCommitSha: commitSha };
    });
  }

  async beginMerge(runId: string, userId: string, commitSha: string): Promise<RunRecord> {
    return this.transaction(async (client) => {
      const result = await client.query(
        `SELECT runs.* FROM runs
         JOIN project_members ON project_members.project_id = runs.project_id
         WHERE runs.id = $1 AND project_members.user_id = $2 FOR UPDATE OF runs`,
        [runId, userId],
      );
      if (!result.rows[0]) throw new Error('RUN_NOT_FOUND');
      const run = runDto(result.rows[0]);
      const gateResult = await client.query('SELECT id, status FROM quality_gates WHERE run_id = $1', [runId]);
      const decision = canMerge({ status: run.status, gates: gateResult.rows.map(gateDto), reviewStatus: run.reviewStatus, humanApproval: run.humanApproval });
      if (!decision.allowed || run.humanApproval?.userId !== userId) throw new Error('RUN_NOT_MERGEABLE');
      if (run.commitSha !== commitSha || run.approvedCommitSha !== commitSha) throw new Error('STALE_APPROVAL');
      await client.query("UPDATE runs SET status = 'MERGING', updated_at = now() WHERE id = $1", [runId]);
      return { ...run, status: 'MERGING' };
    });
  }

  async finishMerge(runId: string, mergedCommitSha: string): Promise<void> {
    const result = await this.pool.query(
      `UPDATE runs SET status = 'MERGED', merged_commit_sha = $2, updated_at = now()
       WHERE id = $1 AND status = 'MERGING' RETURNING id`,
      [runId, mergedCommitSha],
    );
    if (!result.rows[0]) throw new Error('RUN_NOT_MERGING');
  }

  async failMerge(runId: string, error: string): Promise<void> {
    await this.pool.query(
      "UPDATE runs SET status = 'FAILED', error = $2, updated_at = now() WHERE id = $1 AND status = 'MERGING'",
      [runId, error.slice(0, 2_000)],
    );
  }

  private async transaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
}

export type { QueryResultRow, RunStatus, StoryDto };
