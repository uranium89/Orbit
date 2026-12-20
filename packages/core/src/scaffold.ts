/**
 * The contract between a refined story and the quality gates that judge it.
 *
 * Managed repositories start from a known scaffold: a `tests` gate running
 * `node --test` and a `security` gate running `scripts/security-check.mjs`,
 * which reads `agent.js`. A story that only changes documentation therefore
 * fails the security gate even though its diff is correct. These pure helpers
 * put that expectation in front of the agent before it works and turn a gate
 * crash into an actionable, path-free explanation afterwards.
 */

export interface ScaffoldGate {
  id: string;
  command: string;
}

export interface AgentPromptInput {
  title: string;
  refinedStory: string;
  gates: readonly ScaffoldGate[];
}

export interface GateFailureInput {
  gateId: string;
  command: string;
  output: string;
  exitCode?: number | null;
  /** The run workspace; scrubbed from the explanation so a host path never leaks. */
  workspace?: string;
}

export interface GateFailureExplanation {
  gateId: string;
  missingArtifacts: string[];
  summary: string;
  remediation: string;
  /** Summary and remediation together, safe to store as the run error. */
  message: string;
  /** The raw gate output with host paths removed. */
  output: string;
}

export const STORY_NO_CHANGES_MESSAGE =
  'STORY_NO_CHANGES: the agent finished without creating or editing any file, so there is nothing to review. The refined story is probably too vague: name the exact files to create or edit, the expected behavior, and acceptance criteria the project gates can verify, then dispatch a new run.';

const securityScriptGate = (gate: ScaffoldGate): boolean => gate.command.includes('security-check');
const nodeTestGate = (gate: ScaffoldGate): boolean => /\bnode\s+--test\b/.test(gate.command);

/** Artifacts the default scaffold's gates are known to read for this gate set. */
export function expectedScaffoldArtifacts(gates: readonly ScaffoldGate[]): string[] {
  const artifacts = new Set<string>();
  if (gates.some(securityScriptGate)) artifacts.add('agent.js');
  return [...artifacts];
}

/** Human- and agent-readable expectations, bounded to the actual gate set. */
export function scaffoldContract(gates: readonly ScaffoldGate[]): string {
  const gateList = gates.map((gate) => `${gate.id} (\`${gate.command}\`)`).join(', ');
  const artifacts = expectedScaffoldArtifacts(gates);
  const lines = ['Scaffold contract:', `- Quality gates are read from the reviewed base commit and cannot be changed by you: ${gateList}.`];
  if (artifacts.includes('agent.js')) {
    lines.push(
      '- The default managed scaffold security gate runs scripts/security-check.mjs, which reads agent.js. A docs-only change fails it unless the story also delivers agent.js.',
    );
  }
  if (gates.some(nodeTestGate)) {
    lines.push('- The tests gate runs node --test, so deliver executable tests next to the code (for example agent.test.js).');
  }
  lines.push('- Deliver at least one reviewable file change. A no-op run fails without gates, review or approval.');
  lines.push('- Name the exact files you create or edit and make acceptance criteria something these gates can verify.');
  return lines.join('\n');
}

/** JSON prompt for the agent: the existing story fields plus the scaffold contract. */
export function buildAgentPrompt(input: AgentPromptInput): string {
  return JSON.stringify({
    title: input.title,
    refinedStory: input.refinedStory,
    scaffoldContract: scaffoldContract(input.gates),
    qualityGates: input.gates.map((gate) => ({ id: gate.id, command: gate.command })),
    expectedArtifacts: expectedScaffoldArtifacts(input.gates),
  });
}

const missingPathPatterns: RegExp[] = [
  /ENOENT[^\n]*?\b(?:open|opendir|scandir|stat|access|readlink|realpath)\b[^\n]*?['"`]([^'"`\n]+)['"`]/gi,
  /Cannot find module ['"`]([^'"`\n]+)['"`]/gi,
  /Cannot find package ['"`]([^'"`\n]+)['"`]/gi,
  /no such file or directory[^\n]*?['"`]([^'"`\n]+)['"`]/gi,
];

function normalizeArtifact(raw: string, workspace?: string): string {
  let value = raw.trim();
  if (value.startsWith('file://')) value = value.slice('file://'.length);
  if (workspace) {
    const root = workspace.replace(/\/+$/, '');
    if (value === root) return '.';
    if (value.startsWith(`${root}/`)) value = value.slice(root.length + 1);
  }
  // A path outside the known workspace is reduced to its basename: the goal is
  // to name the artifact, never to disclose where the host keeps it.
  if (value.startsWith('/')) {
    const parts = value.split('/').filter(Boolean);
    return parts[parts.length - 1] ?? 'unknown';
  }
  return value.replace(/^\.\//, '');
}

function extractMissingArtifacts(output: string, workspace?: string): string[] {
  const artifacts = new Set<string>();
  for (const pattern of missingPathPatterns) {
    pattern.lastIndex = 0;
    for (const match of output.matchAll(pattern)) {
      const raw = match[1];
      if (raw) artifacts.add(normalizeArtifact(raw, workspace));
    }
  }
  return [...artifacts].filter((artifact) => artifact.length > 0 && artifact !== 'unknown');
}

function sanitizeGateOutput(output: string, workspace?: string): string {
  let text = output;
  if (workspace) {
    const root = workspace.replace(/\/+$/, '');
    text = text.split(`file://${root}`).join('[WORKSPACE]');
    text = text.split(root).join('[WORKSPACE]');
  }
  // Any absolute path still quoted in the output is reduced to its basename.
  text = text.replace(/(['"`])\/(?:[^'"`\n]*\/)?([^'"`\n/]+)\1/g, (_match, quote: string, base: string) => `${quote}${base}${quote}`);
  return text;
}

/**
 * Turns a failed gate into an explanation that names the gate, the missing
 * artifact and the remediation, with the host workspace path removed.
 */
export function explainGateFailure(input: GateFailureInput): GateFailureExplanation {
  const missingArtifacts = extractMissingArtifacts(input.output, input.workspace);
  const gateLabel = `Gate "${input.gateId}" (\`${input.command}\`)`;
  let summary: string;
  let remediation: string;
  if (missingArtifacts.length > 0) {
    const list = missingArtifacts.join(', ');
    summary = `${gateLabel} could not read an expected artifact: ${list}.`;
    const defaultHint = missingArtifacts.includes('agent.js')
      ? " The default managed scaffold's security gate reads agent.js, so a docs-only story fails it."
      : '';
    remediation = `Make the story create or update ${list} (with tests), or update .orbit.yml on the project's default branch so the gate matches the story before dispatch.${defaultHint}`;
  } else {
    summary = `${gateLabel} failed with exit code ${input.exitCode ?? 'unknown'}.`;
    remediation = 'Read the gate output below, correct the delivered change or the story, then dispatch a new run.';
  }
  return {
    gateId: input.gateId,
    missingArtifacts,
    summary,
    remediation,
    message: `${summary} ${remediation}`,
    output: sanitizeGateOutput(input.output, input.workspace),
  };
}
