import type { QualityGate } from './run-policy.ts';

export function reviewEvidence(input: { diff: string; gates: readonly QualityGate[] }): { status: 'approved' | 'rejected'; summary: string } {
  if (input.gates.length === 0 || input.gates.some((gate) => gate.status !== 'passed')) {
    return { status: 'rejected', summary: 'One or more quality gates did not pass.' };
  }
  if (/diff --git a\/(?:\.env|[^ \n]*(?:id_rsa|credentials\.json|\.pem|\.key))/.test(input.diff)) {
    return { status: 'rejected', summary: 'The diff contains a sensitive file that cannot be approved automatically.' };
  }
  if (/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(input.diff)) {
    return { status: 'rejected', summary: 'The diff contains private key material.' };
  }
  return { status: 'approved', summary: `Diff and ${input.gates.length} quality gate${input.gates.length === 1 ? '' : 's'} passed independent policy review.` };
}
