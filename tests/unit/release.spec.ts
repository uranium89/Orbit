import { describe, expect, it } from 'vitest';

import {
  compareSemver,
  createReleaseManifest,
  formatChecksums,
  formatSemver,
  groupCommits,
  isPrerelease,
  parseChecksums,
  parseConventionalCommit,
  parseReleaseTag,
  parseSemver,
  renderChangelogEntry,
  renderReleaseNotes,
  resolveReleaseVersion,
  serializeManifest,
  verifyChecksums,
  type ConventionalCommit,
  type ReleaseArtifact,
  type ReleaseImage,
  type ReleaseManifest,
} from '../../packages/core/src/release';

const sha = 'a'.repeat(40);
const sha256 = 'b'.repeat(64);
const imageId = `sha256:${'c'.repeat(64)}`;

function commit(overrides: Partial<ConventionalCommit> = {}): ConventionalCommit {
  return {
    sha,
    type: 'feat',
    scope: null,
    description: 'add a release',
    breaking: false,
    breakingNote: null,
    ...overrides,
  };
}

function artifact(overrides: Partial<ReleaseArtifact> = {}): ReleaseArtifact {
  return { name: 'orbit-images-0.1.0-rc.1.tar', kind: 'image-archive', sha256, bytes: 1024, ...overrides };
}

function manifest(overrides: Partial<ReleaseManifest> = {}): ReleaseManifest {
  return {
    schemaVersion: 1,
    version: '0.1.0-rc.1',
    date: '2026-01-15',
    git: { sha, tree: 'd'.repeat(40), tag: 'v0.1.0-rc.1', dirty: false },
    toolchain: { node: 'v24.23.0', npm: '12.2.3', docker: '29.1.3', compose: '2.40.3' },
    images: [{ service: 'app', tag: 'orbit-app:0.1.0-rc.1', id: imageId, source: 'release' }],
    desktop: [],
    artifacts: [artifact()],
    ...overrides,
  };
}

describe('semantic versions', () => {
  it('parses, formats and detects prereleases', () => {
    const version = parseSemver('0.1.0-rc.1');
    expect(version).toEqual({ major: 0, minor: 1, patch: 0, prerelease: 'rc.1' });
    expect(formatSemver(version)).toBe('0.1.0-rc.1');
    expect(isPrerelease(version)).toBe(true);
    expect(isPrerelease(parseSemver('0.1.0'))).toBe(false);
  });

  it('rejects malformed versions', () => {
    for (const value of ['', 'v0.1.0', '0.1', '0.1.0.0', '0.1.0-', '01.1.0', '0.1.0-rc..1']) {
      expect(() => parseSemver(value), value).toThrow(/invalid semantic version/i);
    }
  });

  it('orders by semver rules, including numeric prerelease identifiers', () => {
    expect(compareSemver(parseSemver('0.1.0-rc.2'), parseSemver('0.1.0-rc.10'))).toBeLessThan(0);
    expect(compareSemver(parseSemver('0.1.0-rc.1'), parseSemver('0.1.0'))).toBeLessThan(0);
    expect(compareSemver(parseSemver('0.2.0'), parseSemver('0.1.9'))).toBeGreaterThan(0);
    expect(compareSemver(parseSemver('0.1.0'), parseSemver('0.1.0'))).toBe(0);
  });

  it('reads release tags only', () => {
    expect(parseReleaseTag('v0.1.0-rc.1')).toEqual(parseSemver('0.1.0-rc.1'));
    expect(parseReleaseTag('0.1.0')).toBeNull();
    expect(parseReleaseTag('release-candidate')).toBeNull();
  });
});

describe('resolveReleaseVersion', () => {
  it('starts the first candidate from the package version', () => {
    expect(resolveReleaseVersion({ base: '0.1.0', tags: [], bump: 'rc' })).toBe('0.1.0-rc.1');
  });

  it('increments the candidate counter of the same base version', () => {
    expect(resolveReleaseVersion({ base: '0.1.0', tags: ['v0.1.0-rc.1', 'v0.1.0-rc.2'], bump: 'rc' })).toBe('0.1.0-rc.3');
  });

  it('bumps the highest released core version for stable bumps', () => {
    expect(resolveReleaseVersion({ base: '0.1.0', tags: ['v0.1.0-rc.1', 'v0.1.0'], bump: 'patch' })).toBe('0.1.1');
    expect(resolveReleaseVersion({ base: '0.1.0', tags: ['v0.1.0'], bump: 'minor' })).toBe('0.2.0');
    expect(resolveReleaseVersion({ base: '0.1.0', tags: ['v0.2.3'], bump: 'major' })).toBe('1.0.0');
  });

  it('ignores unrelated tags and starts a new candidate after a stable release', () => {
    expect(resolveReleaseVersion({ base: '0.1.0', tags: ['nightly', 'v0.2.0'], bump: 'rc' })).toBe('0.2.0-rc.1');
  });
});

describe('conventional commits', () => {
  it('parses type, scope and description', () => {
    expect(parseConventionalCommit({ sha, subject: 'feat(api): add release endpoint' })).toEqual({
      sha,
      type: 'feat',
      scope: 'api',
      description: 'add release endpoint',
      breaking: false,
      breakingNote: null,
    });
  });

  it('marks a bang and a BREAKING CHANGE footer as breaking', () => {
    expect(parseConventionalCommit({ sha, subject: 'fix!: drop node 20' }).breaking).toBe(true);
    const footer = parseConventionalCommit({ sha, subject: 'feat: rename env', body: 'BREAKING CHANGE: ORBIT_A is now ORBIT_B' });
    expect(footer.breaking).toBe(true);
    expect(footer.breakingNote).toBe('ORBIT_A is now ORBIT_B');
  });

  it('keeps non-conventional subjects as other and rejects a bad sha', () => {
    const merge = parseConventionalCommit({ sha, subject: 'Merge branch main' });
    expect(merge.type).toBe('other');
    expect(merge.description).toBe('Merge branch main');
    expect(() => parseConventionalCommit({ sha: 'abc', subject: 'feat: x' })).toThrow(/40/);
  });
});

describe('changelog grouping', () => {
  it('groups known types in a fixed order, breaking first, unknown types last', () => {
    const grouped = groupCommits([
      commit({ type: 'chore', description: 'bump deps' }),
      commit({ type: 'fix', description: 'repair' }),
      commit({ type: 'feat', description: 'feature' }),
      commit({ type: 'other', description: 'Merge branch' }),
      commit({ type: 'feat', description: 'breaking feature', breaking: true }),
    ]);
    expect(grouped.breaking.map((entry) => entry.description)).toEqual(['breaking feature']);
    expect(grouped.sections.map((section) => section.title)).toEqual(['Features', 'Bug fixes', 'Chores']);
    expect(grouped.other.map((entry) => entry.description)).toEqual(['Merge branch']);
  });

  it('renders a deterministic markdown entry', () => {
    const entry = renderChangelogEntry({
      version: '0.1.0-rc.1',
      date: '2026-01-15',
      commits: [
        commit({ sha: `${'1'.repeat(40)}`, type: 'feat', scope: 'api', description: 'add endpoint' }),
        commit({ sha: `${'2'.repeat(40)}`, type: 'fix', description: 'repair' }),
      ],
    });
    expect(entry).toContain('## 0.1.0-rc.1 - 2026-01-15');
    expect(entry).toContain('### Features');
    expect(entry).toContain('- **api:** add endpoint (1111111)');
    expect(entry).toContain('### Bug fixes');
    expect(entry).toBe(
      renderChangelogEntry({
        version: '0.1.0-rc.1',
        date: '2026-01-15',
        commits: [
          commit({ sha: `${'2'.repeat(40)}`, type: 'fix', description: 'repair' }),
          commit({ sha: `${'1'.repeat(40)}`, type: 'feat', scope: 'api', description: 'add endpoint' }),
        ],
      }),
    );
  });

  it('rejects an invalid version or date', () => {
    expect(() => renderChangelogEntry({ version: 'rc', date: '2026-01-15', commits: [] })).toThrow(/invalid semantic version/i);
    expect(() => renderChangelogEntry({ version: '0.1.0', date: '15/01/2026', commits: [] })).toThrow(/date/i);
  });
});

describe('release manifest', () => {
  it('normalizes and validates a manifest', () => {
    const created = createReleaseManifest(manifest());
    expect(created.version).toBe('0.1.0-rc.1');
    expect(created.artifacts).toHaveLength(1);
  });

  it('rejects a dirty tree, bad provenance and invalid versions', () => {
    expect(() => createReleaseManifest(manifest({ git: { sha, tree: 'd'.repeat(40), tag: null, dirty: true } }))).toThrow(/dirty/);
    expect(() => createReleaseManifest(manifest({ git: { sha: 'abc', tree: 'd'.repeat(40), tag: null, dirty: false } }))).toThrow(/40/);
    expect(() => createReleaseManifest(manifest({ version: '0.1' }))).toThrow(/invalid semantic version/i);
  });

  it('rejects duplicate, unsafe or unhashed artifacts', () => {
    expect(() => createReleaseManifest(manifest({ artifacts: [artifact(), artifact()] }))).toThrow(/duplicate/i);
    expect(() => createReleaseManifest(manifest({ desktop: [artifact()] }))).toThrow(/duplicate/i);
    expect(() => createReleaseManifest(manifest({ artifacts: [artifact({ name: '../escape.tar' })] }))).toThrow(/name/i);
    expect(() => createReleaseManifest(manifest({ artifacts: [artifact({ sha256: 'not-a-hash' })] }))).toThrow(/sha256/i);
    expect(createReleaseManifest(manifest({ artifacts: [artifact({ name: '.env.example', kind: 'compose' })] })).artifacts).toHaveLength(1);
  });

  it('requires an image tag for the release version and a valid image id', () => {
    const wrongTag: ReleaseImage[] = [{ service: 'app', tag: 'orbit-app:0.1.0', id: imageId, source: 'release' }];
    expect(() => createReleaseManifest(manifest({ images: wrongTag }))).toThrow(/version/);
    const wrongId: ReleaseImage[] = [{ service: 'app', tag: 'orbit-app:0.1.0-rc.1', id: 'sha256:xyz', source: 'release' }];
    expect(() => createReleaseManifest(manifest({ images: wrongId }))).toThrow(/image/i);
  });

  it('accepts a pinned base image but rejects latest', () => {
    const base: ReleaseImage[] = [{ service: 'postgres', tag: 'postgres:18.1-alpine', id: imageId, source: 'base' }];
    expect(createReleaseManifest(manifest({ images: base })).images).toHaveLength(1);
    const latest: ReleaseImage[] = [{ service: 'postgres', tag: 'postgres:latest', id: imageId, source: 'base' }];
    expect(() => createReleaseManifest(manifest({ images: latest }))).toThrow(/latest/);
  });

  it('serializes deterministically with sorted keys and a trailing newline', () => {
    const serialized = serializeManifest(manifest());
    expect(serialized.endsWith('\n')).toBe(true);
    expect(serialized).toBe(serializeManifest(manifest()));
    expect(serialized.indexOf('"artifacts"')).toBeLessThan(serialized.indexOf('"version"'));
    expect(JSON.parse(serialized).version).toBe('0.1.0-rc.1');
  });
});

describe('checksums', () => {
  it('formats sorted sha256sum-compatible lines and parses them back', () => {
    const text = formatChecksums([
      { name: 'b.tar', sha256: '2'.repeat(64) },
      { name: 'a.AppImage', sha256: '1'.repeat(64) },
    ]);
    expect(text).toBe(`${'1'.repeat(64)}  a.AppImage\n${'2'.repeat(64)}  b.tar\n`);
    expect(parseChecksums(text)).toEqual([
      { name: 'a.AppImage', sha256: '1'.repeat(64) },
      { name: 'b.tar', sha256: '2'.repeat(64) },
    ]);
  });

  it('reports missing, mismatched and extra artifacts', () => {
    const expected = parseChecksums(`${'1'.repeat(64)}  a\n${'2'.repeat(64)}  b\n`);
    const actual = [
      { name: 'a', sha256: '1'.repeat(64) },
      { name: 'b', sha256: '3'.repeat(64) },
      { name: 'c', sha256: '4'.repeat(64) },
    ];
    expect(verifyChecksums(expected, actual)).toEqual({ ok: false, missing: [], mismatched: ['b'], extra: ['c'] });
    expect(verifyChecksums(expected, expected)).toEqual({ ok: true, missing: [], mismatched: [], extra: [] });
  });

  it('rejects malformed checksum lines', () => {
    expect(() => parseChecksums('nope')).toThrow(/checksum/i);
    expect(() => parseChecksums(`${'z'.repeat(64)}  a\n`)).toThrow(/checksum/i);
  });
});

describe('release notes', () => {
  it('renders install, verify and rollback instructions from the manifest', () => {
    const notes = renderReleaseNotes({
      version: '0.1.0-rc.1',
      date: '2026-01-15',
      gitSha: sha,
      commits: [commit({ scope: 'api', description: 'add endpoint' })],
      artifacts: [artifact()],
      images: [{ service: 'app', tag: 'orbit-app:0.1.0-rc.1', id: imageId, source: 'release' }],
      desktop: [{ name: 'Orbit-0.1.0-rc.1-x86_64.AppImage', kind: 'desktop', sha256, bytes: 10 }],
      residualRisks: ['live fa acceptance not run'],
    });
    expect(notes).toContain('# Orbit 0.1.0-rc.1');
    expect(notes).toContain(`Source commit: \`${sha}\``);
    expect(notes).toContain('sha256sum -c SHA256SUMS');
    expect(notes).toContain('orbit-app:0.1.0-rc.1');
    expect(notes).toContain('docker load');
    expect(notes).toContain('Rollback');
    expect(notes).toContain('live fa acceptance not run');
    expect(notes).toContain('not a live-model claim');
  });

  it('is deterministic regardless of input order', () => {
    const input = {
      version: '0.1.0-rc.1',
      date: '2026-01-15',
      gitSha: sha,
      images: [
        { service: 'web', tag: 'orbit-web:0.1.0-rc.1', id: imageId, source: 'release' },
        { service: 'app', tag: 'orbit-app:0.1.0-rc.1', id: imageId, source: 'release' },
      ],
    } as const;
    const first = renderReleaseNotes({ ...input, commits: [], artifacts: [], desktop: [] });
    const second = renderReleaseNotes({
      ...input,
      images: [...input.images].reverse(),
      commits: [],
      artifacts: [],
      desktop: [],
    });
    expect(first).toBe(second);
  });
});
