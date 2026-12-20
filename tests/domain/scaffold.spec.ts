import { describe, expect, it } from 'vitest';

import { buildAgentPrompt, explainGateFailure, scaffoldContract, STORY_NO_CHANGES_MESSAGE } from '@orbit/core';

const defaultGates = [
  { id: 'tests', command: 'node --test' },
  { id: 'security', command: 'node scripts/security-check.mjs' },
];

describe('scaffold contract', () => {
  it('names the actual gates and the artifacts the default scaffold reads', () => {
    const contract = scaffoldContract(defaultGates);
    expect(contract).toContain('tests');
    expect(contract).toContain('node --test');
    expect(contract).toContain('security');
    expect(contract).toContain('agent.js');
    expect(contract).toMatch(/reviewable/i);
  });

  it('does not invent artifact expectations for unrelated gates', () => {
    const contract = scaffoldContract([{ id: 'lint', command: 'npm run lint' }]);
    expect(contract).not.toContain('agent.js');
    expect(contract).toContain('lint');
  });

  it('builds a prompt that keeps the existing story fields and adds the contract', () => {
    const prompt = JSON.parse(buildAgentPrompt({ title: 'Title', refinedStory: 'Refined', gates: defaultGates })) as {
      title: string;
      refinedStory: string;
      qualityGates: unknown;
      expectedArtifacts: string[];
      scaffoldContract: string;
    };
    expect(prompt).toMatchObject({ title: 'Title', refinedStory: 'Refined' });
    expect(prompt.qualityGates).toEqual(defaultGates);
    expect(prompt.expectedArtifacts).toContain('agent.js');
    expect(prompt.scaffoldContract).toBe(scaffoldContract(defaultGates));
  });
});

describe('gate failure explanation', () => {
  const workspace = '/tmp/orbit-run-abc123';

  it('explains a missing scaffold artifact and removes the workspace path', () => {
    const explanation = explainGateFailure({
      gateId: 'security',
      command: 'node scripts/security-check.mjs',
      exitCode: 1,
      workspace,
      output: `node:internal/fs/utils:354\n  throw err;\n  ^\n\nError: ENOENT: no such file or directory, open '${workspace}/agent.js'\n    at Object.readFileSync (node:fs:441:3)`,
    });
    expect(explanation.missingArtifacts).toEqual(['agent.js']);
    expect(explanation.message).toContain('security');
    expect(explanation.message).toContain('agent.js');
    expect(explanation.message).toContain('default managed scaffold');
    expect(explanation.message).toContain('docs-only');
    expect(explanation.message).not.toContain(workspace);
    expect(explanation.output).not.toContain(workspace);
    expect(explanation.output).toContain('agent.js');
  });

  it('normalizes file URLs and relative module paths', () => {
    expect(
      explainGateFailure({
        gateId: 'security',
        command: 'node scripts/security-check.mjs',
        workspace,
        output: `Error: Cannot find module 'file://${workspace}/agent.js'`,
      }).missingArtifacts,
    ).toEqual(['agent.js']);
    expect(explainGateFailure({ gateId: 'security', command: 'x', output: "Error: Cannot find module './agent.js'" }).missingArtifacts).toEqual(['agent.js']);
  });

  it('falls back to a generic, path-free explanation for other failures', () => {
    const explanation = explainGateFailure({
      gateId: 'tests',
      command: 'node --test',
      exitCode: 1,
      workspace,
      output: `not ok 1 - sees ${workspace}/secret.txt`,
    });
    expect(explanation.missingArtifacts).toEqual([]);
    expect(explanation.message).toContain('tests');
    expect(explanation.message).toContain('exit code 1');
    expect(explanation.output).not.toContain(workspace);
    expect(explanation.output).toContain('secret.txt');
  });

  it('never echoes an absolute host path even without a workspace', () => {
    const explanation = explainGateFailure({
      gateId: 'security',
      command: 'x',
      output: "Error: ENOENT: no such file or directory, open '/home/operator/checkout/agent.js'",
    });
    expect(explanation.missingArtifacts).toEqual(['agent.js']);
    expect(JSON.stringify(explanation)).not.toContain('/home/operator');
  });

  it('provides an actionable no-op story message', () => {
    expect(STORY_NO_CHANGES_MESSAGE).toContain('STORY_NO_CHANGES');
    expect(STORY_NO_CHANGES_MESSAGE).toMatch(/refined story/i);
    expect(STORY_NO_CHANGES_MESSAGE).toMatch(/files to create or edit/i);
  });
});
