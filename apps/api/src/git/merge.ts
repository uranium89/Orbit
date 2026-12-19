import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { git, type RunRecord } from '@orbit/database';

/**
 * Merges exactly the human-approved commit. The branch head, the approved
 * commit and the reviewed base must all still match, the merge must contain the
 * approved commit, and the pushed remote head is verified. Any failure is
 * collapsed into a safe error code so paths or git stderr never reach the store.
 */
export async function mergeApprovedCommit(repositoryPath: string, run: RunRecord, defaultBranch = 'main'): Promise<string> {
  if (!run.commitSha || run.branchName !== `run/${run.id}`) throw new Error('STALE_APPROVAL');
  const workspace = await mkdtemp(resolve(tmpdir(), 'orbit-merge-'));
  try {
    await git(['clone', '--no-local', repositoryPath, workspace]);
    await git(['config', 'user.email', 'orbit@localhost'], workspace);
    await git(['config', 'user.name', 'Orbit merge'], workspace);
    await git(['fetch', 'origin', `refs/heads/${run.branchName}:refs/remotes/origin/${run.branchName}`], workspace);
    const branchHead = await git(['rev-parse', `refs/remotes/origin/${run.branchName}`], workspace);
    if (branchHead !== run.commitSha) throw new Error('STALE_APPROVAL');
    await git(['checkout', defaultBranch], workspace);
    const baseHead = await git(['rev-parse', `refs/heads/${defaultBranch}`], workspace);
    if (!run.baseCommitSha || baseHead !== run.baseCommitSha) throw new Error('STALE_APPROVAL');
    await git(['merge', '--no-ff', '--no-edit', run.commitSha], workspace);
    await git(['merge-base', '--is-ancestor', run.commitSha, 'HEAD'], workspace);
    const mergedCommitSha = await git(['rev-parse', 'HEAD'], workspace);
    await git(['push', 'origin', `HEAD:refs/heads/${defaultBranch}`], workspace);
    const remoteHead = (await git(['ls-remote', 'origin', `refs/heads/${defaultBranch}`], workspace)).split(/\s+/)[0];
    if (remoteHead !== mergedCommitSha) throw new Error('MERGE_PUSH_UNVERIFIED');
    return mergedCommitSha;
  } catch (error) {
    if (error instanceof Error && error.message === 'STALE_APPROVAL') throw error;
    throw new Error('MERGE_FAILED');
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
}
