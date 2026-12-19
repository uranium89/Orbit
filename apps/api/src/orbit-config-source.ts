import { parseOrbitConfig, type OrbitConfig } from '@orbit/contracts';
import { git } from '@orbit/database';

// Git messages differ across versions; anything that means "the path or
// revision is absent" is a uniform 404 at the API boundary.
const MISSING_PATH = /does not exist|exists on disk|unknown revision|invalid object name|bad revision|not a valid object name/i;

/**
 * Reads and validates .orbit.yml from a project's bare repository default
 * branch. Returns null when the file is absent; throws OrbitConfigError when
 * the repository configuration violates the versioned contract.
 */
export async function readProjectOrbitConfig(repositoryPath: string, branch: string): Promise<OrbitConfig | null> {
  let source: string;
  try {
    source = await git(['show', `${branch}:.orbit.yml`], repositoryPath);
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (MISSING_PATH.test(message)) return null;
    throw error;
  }
  return parseOrbitConfig(source);
}
