import { readFile } from 'node:fs/promises';
import { assertTransition, authorizeMerge, mergeReadiness, retryDecision, type QualityGate, type RunActor, type RunTransitionCause } from '@orbit/core';
import type { RunStatus, StoryDto } from '@orbit/contracts';
import { Pool, type PoolClient, type QueryResultRow } from 'pg';

import { assertSchemaCompatible, availableMigrations } from './schema.ts';

import {
  claimedRunDto,
  eventDto,
  gateDto,
  projectDto,
  runDto,
  runTransitionDto,
  storyDto,
  userDto,
  type ClaimedRun,
  type EvidenceRecord,
  type ProjectRecord,
  type RunRecord,
  type RunTransitionRecord,
  type UserRecord,
} from './records.ts';
import type { RunEventDto, StoryDto as PublicStoryDto } from '@orbit/contracts';

export interface RunSignalRow {
  id: string;
  status: string;
  attempt: number;
  maxAttempts: number;
  createdAt: string;
  updatedAt: string;
  leaseOwner: string | null;
  leaseUntil: string | null;
  error: string | null;
}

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

  /** Bounded run metadata for operational signals; never story text, diffs or agent output. */
  async listRunSignals(limit = 1_000): Promise<RunSignalRow[]> {
    const result = await this.pool.query(
      `SELECT id, status, attempt, max_attempts, created_at, updated_at, lease_owner, lease_until, error
       FROM runs ORDER BY created_at DESC LIMIT $1`,
      [Math.min(Math.max(limit, 1), 5_000)],
    );
    return result.rows.map((row: QueryResultRow) => ({
      id: String(row.id),
      status: String(row.status),
      attempt: Number(row.attempt),
      maxAttempts: Number(row.max_attempts),
      createdAt: new Date(row.created_at as string | Date).toISOString(),
      updatedAt: new Date(row.updated_at as string | Date).toISOString(),
      leaseOwner: row.lease_owner ? String(row.lease_owner) : null,
      leaseUntil: row.lease_until ? new Date(row.lease_until as string | Date).toISOString() : null,
      error: row.error ? String(row.error) : null,
    }));
  }

  async listSchemaMigrations(): Promise<string[]> {
    const result = await this.pool.query('SELECT name FROM schema_migrations ORDER BY name');
    return result.rows.map((row: QueryResultRow) => String(row.name));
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
      const names = await availableMigrations();
      const recorded = await client.query('SELECT name FROM schema_migrations ORDER BY name');
      // Refuse to run an older application against a newer schema (for example
      // after an application rollback that skipped the pre-upgrade backup).
      assertSchemaCompatible(
        recorded.rows.map((row: { name: string }) => row.name),
        names,
      );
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
    await this.pool.query('INSERT INTO sessions (id, token_hash, user_id, expires_at) VALUES (gen_random_uuid(), $1, $2, $3)', [tokenHash, userId, expiresAt]);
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
      const result = await client.query('INSERT INTO projects (id, owner_id, name, repository_path) VALUES ($1, $2, $3, $4) RETURNING *', [
        id,
        ownerId,
        name,
        repositoryPath,
      ]);
      await client.query("INSERT INTO project_members (project_id, user_id, role) VALUES ($1, $2, 'owner')", [id, ownerId]);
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

  /**
   * Idempotent dispatch. The upsert returns the winning row even when a
   * concurrent request is still committing, so duplicate dispatches converge on
   * one run instead of racing into a spurious conflict.
   */
  async createRun(input: {
    id: string;
    projectId: string;
    storyId: string;
    idempotencyKey: string;
    actor?: RunActor;
  }): Promise<{ run: RunRecord; created: boolean }> {
    const branchName = `run/${input.id}`;
    const actor: RunActor = input.actor ?? { type: 'system', id: 'orbit-api' };
    return this.transaction(async (client) => {
      const result = await client.query(
        `INSERT INTO runs (id, project_id, story_id, status, idempotency_key, branch_name)
         VALUES ($1, $2, $3, 'QUEUED', $4, $5)
         ON CONFLICT (project_id, idempotency_key) DO UPDATE SET idempotency_key = runs.idempotency_key
         RETURNING *, (xmax = 0) AS created`,
        [input.id, input.projectId, input.storyId, input.idempotencyKey, branchName],
      );
      const row = result.rows[0]!;
      const run = runDto(row);
      if (run.storyId !== input.storyId) throw new Error('RUN_IDEMPOTENCY_CONFLICT');
      const created = row.created === true;
      if (created) {
        await this.recordTransition(client, {
          runId: run.id,
          from: null,
          to: 'QUEUED',
          cause: 'run.dispatched',
          actor,
          attempt: run.attempt,
          detail: { storyId: run.storyId },
        });
      }
      return { run, created };
    });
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
    const result = await this.pool.query('SELECT * FROM run_events WHERE run_id = $1 AND sequence > $2 ORDER BY sequence LIMIT $3', [
      runId,
      after,
      Math.min(Math.max(limit, 1), 500),
    ]);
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

  /** Leases the oldest queued run. Expired leases are handled by reapExpiredRuns, never re-claimed in place. */
  async claimRun(workerId: string, leaseSeconds = 120): Promise<ClaimedRun | null> {
    if (!Number.isInteger(leaseSeconds) || leaseSeconds < 1) throw new Error('INVALID_LEASE_SECONDS');
    return this.transaction(async (client) => {
      const candidate = await client.query(
        `SELECT runs.*, projects.repository_path, projects.default_branch,
           stories.title AS story_title, stories.refined_story
         FROM runs JOIN projects ON projects.id = runs.project_id
         JOIN stories ON stories.id = runs.story_id
         WHERE runs.status = 'QUEUED'
         ORDER BY runs.created_at FOR UPDATE OF runs SKIP LOCKED LIMIT 1`,
      );
      const row = candidate.rows[0];
      if (!row) return null;
      assertTransition('QUEUED', 'RUNNING');
      const claimed = await client.query(
        `UPDATE runs SET status = 'RUNNING', attempt = attempt + 1, lease_owner = $2,
           lease_until = now() + make_interval(secs => $3), error = NULL, updated_at = now()
         WHERE id = $1 AND status = 'QUEUED' RETURNING *`,
        [row.id, workerId, leaseSeconds],
      );
      const run = claimed.rows[0]!;
      await this.recordTransition(client, {
        runId: String(run.id),
        from: 'QUEUED',
        to: 'RUNNING',
        cause: 'lease.claimed',
        actor: { type: 'worker', id: workerId },
        attempt: Number(run.attempt),
        detail: { leaseSeconds },
      });
      return claimedRunDto({ ...row, ...run });
    });
  }

  async renewLease(runId: string, workerId: string, leaseSeconds = 120): Promise<boolean> {
    const result = await this.pool.query(
      `UPDATE runs SET lease_until = now() + make_interval(secs => $3), updated_at = now()
       WHERE id = $1 AND lease_owner = $2 AND status IN ('RUNNING','TESTING') AND lease_until > now()`,
      [runId, workerId, leaseSeconds],
    );
    return (result.rowCount ?? 0) > 0;
  }

  async setTesting(runId: string, workerId: string): Promise<void> {
    await this.transaction(async (client) => {
      const current = await client.query('SELECT * FROM runs WHERE id = $1 AND lease_owner = $2 FOR UPDATE', [runId, workerId]);
      if (!current.rows[0]) throw new Error('RUN_LEASE_LOST');
      const run = runDto(current.rows[0]);
      assertTransition(run.status, 'TESTING');
      const updated = await client.query(
        `UPDATE runs SET status = 'TESTING', updated_at = now()
         WHERE id = $1 AND status = $2 AND lease_owner = $3 RETURNING id`,
        [runId, run.status, workerId],
      );
      if (!updated.rows[0]) throw new Error('RUN_LEASE_LOST');
      await this.recordTransition(client, {
        runId,
        from: run.status,
        to: 'TESTING',
        cause: 'gates.started',
        actor: { type: 'worker', id: workerId },
        attempt: run.attempt,
      });
    });
  }

  /**
   * Applies the retry ceiling: below maxAttempts the run is re-queued, otherwise
   * it becomes terminal FAILED. A non-retryable failure (authentication or
   * configuration) is terminal immediately instead of burning attempts.
   */
  async retryRun(runId: string, workerId: string, error: string, options: { retryable?: boolean } = {}): Promise<'QUEUED' | 'FAILED'> {
    return this.transaction(async (client) => {
      const current = await client.query('SELECT * FROM runs WHERE id = $1 AND lease_owner = $2 FOR UPDATE', [runId, workerId]);
      if (!current.rows[0]) throw new Error('RUN_LEASE_LOST');
      const run = runDto(current.rows[0]);
      const next = options.retryable === false ? 'FAILED' : retryDecision(run.attempt, run.maxAttempts);
      assertTransition(run.status, next);
      const updated = await client.query(
        `UPDATE runs SET status = $3, error = $4, lease_owner = NULL, lease_until = NULL, updated_at = now()
         WHERE id = $1 AND status = $2 AND lease_owner = $5 RETURNING id`,
        [runId, run.status, next, error.slice(0, 2_000), workerId],
      );
      if (!updated.rows[0]) throw new Error('RUN_LEASE_LOST');
      await this.recordTransition(client, {
        runId,
        from: run.status,
        to: next,
        cause: next === 'QUEUED' ? 'retry.scheduled' : 'attempts.exhausted',
        actor: { type: 'worker', id: workerId },
        attempt: run.attempt,
        detail: { error: error.slice(0, 500), retryable: options.retryable ?? true },
      });
      return next;
    });
  }

  /**
   * Reclaims runs whose worker disappeared. A run below the retry ceiling goes
   * back to QUEUED so another worker can pick it up; otherwise it ends FAILED so
   * worker loss always converges on an observable terminal state.
   */
  async reapExpiredRuns(limit = 10, actorId = 'orbit-reaper'): Promise<{ runId: string; from: RunStatus; to: RunStatus }[]> {
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error('INVALID_REAP_LIMIT');
    return this.transaction(async (client) => {
      const expired = await client.query(
        `SELECT id FROM runs WHERE status IN ('RUNNING','TESTING') AND lease_until < now()
         ORDER BY lease_until FOR UPDATE SKIP LOCKED LIMIT $1`,
        [limit],
      );
      const reaped: { runId: string; from: RunStatus; to: RunStatus }[] = [];
      for (const row of expired.rows) {
        const current = await client.query('SELECT * FROM runs WHERE id = $1', [String(row.id)]);
        const run = runDto(current.rows[0]!);
        const next = retryDecision(run.attempt, run.maxAttempts);
        assertTransition(run.status, next);
        const updated = await client.query(
          `UPDATE runs SET status = $2, lease_owner = NULL, lease_until = NULL, error = $3, updated_at = now()
           WHERE id = $1 AND status = $4 RETURNING id`,
          [run.id, next, next === 'FAILED' ? 'LEASE_EXPIRED: retry ceiling reached' : 'LEASE_EXPIRED: worker lost; requeued', run.status],
        );
        if (!updated.rows[0]) continue;
        await this.recordTransition(client, {
          runId: run.id,
          from: run.status,
          to: next,
          cause: next === 'FAILED' ? 'attempts.exhausted' : 'lease.expired',
          actor: { type: 'system', id: actorId },
          attempt: run.attempt,
          detail: { previousLeaseOwner: run.leaseOwner, previousLeaseUntil: run.leaseUntil },
        });
        reaped.push({ runId: run.id, from: run.status, to: next });
      }
      return reaped;
    });
  }

  async listTransitions(runId: string, after = 0, limit = 200): Promise<RunTransitionRecord[]> {
    const result = await this.pool.query('SELECT * FROM run_transitions WHERE run_id = $1 AND id > $2 ORDER BY id LIMIT $3', [
      runId,
      after,
      Math.min(Math.max(limit, 1), 500),
    ]);
    return result.rows.map(runTransitionDto);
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
    baseCommitSha?: string;
  }): Promise<void> {
    await this.transaction(async (client) => {
      const current = await client.query('SELECT * FROM runs WHERE id = $1 AND lease_owner = $2 FOR UPDATE', [input.runId, input.workerId]);
      if (!current.rows[0]) throw new Error('RUN_LEASE_LOST');
      const run = runDto(current.rows[0]);
      const next: RunStatus = input.reviewStatus === 'approved' ? 'AWAITING_APPROVAL' : 'FAILED';
      assertTransition(run.status, next);
      const updated = await client.query(
        `UPDATE runs SET status = $3,
           commit_sha = $4, review_status = $5, error = CASE WHEN $5 = 'approved' THEN NULL ELSE $6 END,
           review_summary = $6, base_commit_sha = COALESCE($8, base_commit_sha),
           lease_owner = NULL, lease_until = NULL, updated_at = now()
         WHERE id = $1 AND status = $2 AND lease_owner = $7 RETURNING id`,
        [input.runId, run.status, next, input.commitSha, input.reviewStatus, input.reviewSummary, input.workerId, input.baseCommitSha ?? null],
      );
      if (!updated.rows[0]) throw new Error('RUN_LEASE_LOST');
      await this.recordTransition(client, {
        runId: input.runId,
        from: run.status,
        to: next,
        cause: input.reviewStatus === 'approved' ? 'gates.completed' : 'execution.failed',
        actor: { type: 'worker', id: input.workerId },
        attempt: run.attempt,
        detail: { commitSha: input.commitSha, reviewStatus: input.reviewStatus, gates: input.gates.map((gate) => ({ id: gate.id, status: gate.status })) },
      });
      await client.query('DELETE FROM quality_gates WHERE run_id = $1', [input.runId]);
      for (const gate of input.gates) {
        await client.query('INSERT INTO quality_gates (run_id, id, status, output) VALUES ($1, $2, $3, $4)', [
          input.runId,
          gate.id,
          gate.status,
          'output' in gate ? String(gate.output).slice(0, 100_000) : '',
        ]);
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
      const gateResult = await client.query('SELECT id, status FROM quality_gates WHERE run_id = $1', [runId]);
      const readiness = mergeReadiness({ status: run.status, gates: gateResult.rows.map(gateDto), reviewStatus: run.reviewStatus });
      if (readiness) throw new Error(readiness);
      if (run.commitSha !== commitSha) throw new Error('STALE_APPROVAL');
      // An existing approval is authoritative: another user cannot silently supersede it.
      if (run.humanApproval && run.humanApproval.userId !== userId) throw new Error('STALE_APPROVAL');
      await client.query(
        `UPDATE runs SET approved_by = $2, approved_at = now(), approved_commit_sha = $3, updated_at = now()
         WHERE id = $1`,
        [runId, userId, commitSha],
      );
      return { ...run, humanApproval: { userId, approvedAt: new Date().toISOString() }, approvedCommitSha: commitSha };
    });
  }

  async beginMerge(runId: string, userId: string, commitSha: string, currentBaseCommitSha?: string): Promise<RunRecord> {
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
      const decision = authorizeMerge({
        status: run.status,
        gates: gateResult.rows.map(gateDto),
        reviewStatus: run.reviewStatus,
        humanApproval: run.humanApproval,
        commitSha: run.commitSha,
        approvedCommitSha: run.approvedCommitSha,
        baseCommitSha: run.baseCommitSha,
        currentBaseCommitSha: currentBaseCommitSha ?? run.baseCommitSha,
      });
      if (!decision.allowed || run.humanApproval?.userId !== userId) throw new Error(decision.allowed ? 'RUN_NOT_MERGEABLE' : decision.reason);
      if (run.commitSha !== commitSha) throw new Error('STALE_APPROVAL');
      assertTransition(run.status, 'MERGING');
      const updated = await client.query("UPDATE runs SET status = 'MERGING', updated_at = now() WHERE id = $1 AND status = $2 RETURNING id", [
        runId,
        run.status,
      ]);
      if (!updated.rows[0]) throw new Error('RUN_NOT_MERGEABLE');
      await this.recordTransition(client, {
        runId,
        from: run.status,
        to: 'MERGING',
        cause: 'merge.requested',
        actor: { type: 'user', id: userId },
        attempt: run.attempt,
        detail: { commitSha },
      });
      return { ...run, status: 'MERGING' };
    });
  }

  async finishMerge(runId: string, mergedCommitSha: string, actor: RunActor = { type: 'system', id: 'orbit-api' }): Promise<void> {
    await this.transaction(async (client) => {
      const current = await client.query('SELECT * FROM runs WHERE id = $1 FOR UPDATE', [runId]);
      if (!current.rows[0]) throw new Error('RUN_NOT_FOUND');
      const run = runDto(current.rows[0]);
      if (run.status !== 'MERGING') throw new Error('RUN_NOT_MERGING');
      assertTransition(run.status, 'MERGED');
      const updated = await client.query(
        `UPDATE runs SET status = 'MERGED', merged_commit_sha = $2, error = NULL, updated_at = now()
         WHERE id = $1 AND status = 'MERGING' RETURNING id`,
        [runId, mergedCommitSha],
      );
      if (!updated.rows[0]) throw new Error('RUN_NOT_MERGING');
      await this.recordTransition(client, {
        runId,
        from: 'MERGING',
        to: 'MERGED',
        cause: 'merge.completed',
        actor,
        attempt: run.attempt,
        detail: { mergedCommitSha },
      });
    });
  }

  /** Records a failed merge without touching an already terminal run. */
  async failMerge(runId: string, error: string, actor: RunActor = { type: 'system', id: 'orbit-api' }): Promise<boolean> {
    return this.transaction(async (client) => {
      const current = await client.query('SELECT * FROM runs WHERE id = $1 FOR UPDATE', [runId]);
      if (!current.rows[0]) return false;
      const run = runDto(current.rows[0]);
      if (run.status !== 'MERGING') return false;
      assertTransition(run.status, 'FAILED');
      const updated = await client.query(
        `UPDATE runs SET status = 'FAILED', error = $2, updated_at = now()
         WHERE id = $1 AND status = 'MERGING' RETURNING id`,
        [runId, error.slice(0, 2_000)],
      );
      if (!updated.rows[0]) return false;
      await this.recordTransition(client, {
        runId,
        from: 'MERGING',
        to: 'FAILED',
        cause: 'merge.failed',
        actor,
        attempt: run.attempt,
        detail: { error: error.slice(0, 500) },
      });
      return true;
    });
  }

  private async recordTransition(
    client: PoolClient,
    input: {
      runId: string;
      from: RunStatus | null;
      to: RunStatus;
      cause: RunTransitionCause;
      actor: RunActor;
      attempt: number;
      detail?: Record<string, unknown>;
    },
  ): Promise<void> {
    await client.query(
      `INSERT INTO run_transitions (run_id, from_status, to_status, cause, actor_type, actor_id, attempt, detail)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)`,
      [input.runId, input.from, input.to, input.cause, input.actor.type, input.actor.id.slice(0, 200), input.attempt, JSON.stringify(input.detail ?? {})],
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
