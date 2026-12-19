import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { git, type RunRecord } from '@orbit/database';

export async function mergeApprovedCommit(repositoryPath: string, run: RunRecord): Promise<string> {
  if (!run.commitSha || run.branchName !== `run/${run.id}`) throw new Error('STALE_APPROVAL');
  const workspace = await mkdtemp(resolve(tmpdir(), 'orbit-merge-'));
  try {
    await git(['clone', '--no-local', repositoryPath, workspace]);
    await git(['config', 'user.email', 'orbit@localhost'], workspace);
    await git(['config', 'user.name', 'Orbit merge'], workspace);
    await git(['fetch', 'origin', `refs/heads/${run.branchName}:refs/remotes/origin/${run.branchName}`], workspace);
    const branchHead = await git(['rev-parse', `refs/remotes/origin/${run.branchName}`], workspace);
    if (branchHead !== run.commitSha) throw new Error('STALE_APPROVAL');
    await git(['checkout', 'main'], workspace);
    await git(['merge', '--no-ff', '--no-edit', run.commitSha], workspace);
    const mergedCommitSha = await git(['rev-parse', 'HEAD'], workspace);
    await git(['push', 'origin', 'HEAD:refs/heads/main'], workspace);
    return mergedCommitSha;
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
}
