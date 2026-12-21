import { expect, test } from '@playwright/test';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

import { expectUiStyled, watchCspViolations } from './ui-style';
import { createProject, createStory, dispatchStory, expectNoHorizontalOverflow, login, openProjectRuns, uniqueName, waitForApproval } from './flow';

/** The subset of the API the browser run record keeps: ids, statuses and the exact diff. */
interface BrowserRunRecord {
  run: {
    run: { id: string; status: string; commitSha: string | null; mergedCommitSha: string | null; humanApproval: { userId: string; approvedAt: string } | null };
  };
  evidence: { evidence: { gates: Array<{ id: string; status: string }>; review: { status: string }; diff: string } };
  events: { events: Array<{ sequence: number; type: string }> };
  transitions: { transitions: Array<{ fromStatus: string | null; toStatus: string; actorType: string }> };
}

/** Merges this browser run into reports/browser-execution.json, keyed by Playwright project. */
function writeBrowserRecord(project: string, record: Record<string, unknown>): void {
  const path = resolve(process.cwd(), 'reports/browser-execution.json');
  let existing: Record<string, unknown> = {};
  try {
    existing = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
  } catch {
    existing = {};
  }
  existing[project] = record;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(existing, null, 2)}\n`);
}

test('a person can go from login to an approved and merged run', async ({ page, isMobile }, testInfo) => {
  const cspViolations = watchCspViolations(page);
  await login(page);

  // Keyboard operation: the skip link is the first stop and moves focus to main.
  await page.keyboard.press('Tab');
  const skipLink = page.getByRole('link', { name: 'Skip to main content' });
  await expect(skipLink).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#main-content')).toBeFocused();

  const projectName = uniqueName('Browser project');
  await createProject(page, projectName);

  await expectNoHorizontalOverflow(page);

  const storyTitle = uniqueName('Browser story');
  await createStory(page, {
    title: storyTitle,
    description: 'Create a small deterministic implementation with executable evidence for the browser flow.',
    criteria: 'Gates pass, the exact diff is visible, and a human approves before merge.',
  });

  // The stories workspace stays responsive: one column on phones, two on desktop.
  const columns = await page.locator('.project-grid').evaluate((element) => getComputedStyle(element).gridTemplateColumns.split(' ').filter(Boolean).length);
  expect(columns).toBe(isMobile ? 1 : 2);
  await expectNoHorizontalOverflow(page);
  await dispatchStory(page, storyTitle);
  const runId = /#\/runs\/([0-9a-f-]{36})/.exec(page.url())?.[1];
  if (!runId) throw new Error(`Run page URL does not carry a run id: ${page.url()}`);

  // Monitoring: the live feed is labelled and the run history is readable.
  await expect(page.locator('.connection')).toContainText(/live updates|connecting/i);
  await expect(page.getByRole('heading', { name: 'Timeline' })).toBeVisible();
  await waitForApproval(page);
  // The run page keeps its Tailwind styling (cards, buttons, badges) while the
  // live evidence stream updates; a blocked CSS asset would fail here.
  await expectUiStyled(page, 'run awaiting approval');

  // Evidence is inspectable before approval.
  await expect(page.locator('.gate-list li').filter({ hasText: 'tests' }).locator('.badge')).toHaveText('passed');
  await expect(page.locator('.gate-list li').filter({ hasText: 'security' }).locator('.badge')).toHaveText('passed');
  await expect(page.getByText('What approval does:')).toBeVisible();
  await expect(page.getByLabel('Exact diff of the agent change')).toContainText('agent.js');
  await expect(page.getByRole('heading', { name: 'Run history' })).toBeVisible();
  await expectNoHorizontalOverflow(page);

  // Human approval, then the separate merge action for the approver.
  await page.getByRole('button', { name: /^Approve commit/ }).click();
  const mergeButton = page.getByRole('button', { name: 'Merge and push approved commit' });
  await expect(mergeButton).toBeVisible();
  await mergeButton.click();
  const mergeDialog = page.getByRole('dialog', { name: 'Merge this commit?' });
  await expect(mergeDialog).toBeVisible();
  const confirmMerge = mergeDialog.getByRole('button', { name: 'Confirm merge' });
  await expect(confirmMerge).toBeDisabled();
  await mergeDialog.getByRole('checkbox').check();
  await expect(confirmMerge).toBeEnabled();
  await confirmMerge.click();
  await expect(page.locator('.run-meta .badge')).toHaveText('merged', { timeout: 60_000 });

  // Retain the browser execution record for the release evidence: the same run
  // the person drove, read back through the same authenticated origin.
  const browserRecord = await page.evaluate(async (id: string): Promise<BrowserRunRecord> => {
    const get = async <T>(path: string): Promise<T> => {
      const response = await fetch(path);
      if (!response.ok) throw new Error(`${path} -> ${response.status}`);
      return (await response.json()) as T;
    };
    const [run, evidence, events, transitions] = await Promise.all([
      get<BrowserRunRecord['run']>(`/api/runs/${id}`),
      get<BrowserRunRecord['evidence']>(`/api/runs/${id}/evidence`),
      get<BrowserRunRecord['events']>(`/api/runs/${id}/events`),
      get<BrowserRunRecord['transitions']>(`/api/runs/${id}/transitions`),
    ]);
    return { run, evidence, events, transitions };
  }, runId);
  const finishedRun = browserRecord.run.run;
  const gates = browserRecord.evidence.evidence.gates;
  const eventTypes = browserRecord.events.events.map((event) => event.type);
  const transitions = browserRecord.transitions.transitions.map((transition) => `${transition.fromStatus}->${transition.toStatus}:${transition.actorType}`);
  expect(finishedRun.status).toBe('MERGED');
  expect(finishedRun.commitSha).toMatch(/^[0-9a-f]{40}$/);
  expect(finishedRun.mergedCommitSha).toMatch(/^[0-9a-f]{40}$/);
  expect(finishedRun.humanApproval).not.toBeNull();
  expect(gates.length).toBeGreaterThan(0);
  expect(gates.every((gate) => gate.status === 'passed')).toBe(true);
  expect(browserRecord.evidence.evidence.review.status).toBe('approved');
  expect(browserRecord.evidence.evidence.diff.length).toBeGreaterThan(0);
  expect(eventTypes).toEqual(expect.arrayContaining(['human.approved', 'merge.started', 'merge.completed']));
  expect(transitions).toEqual(expect.arrayContaining(['AWAITING_APPROVAL->MERGING:user', 'MERGING->MERGED:user']));
  writeBrowserRecord(testInfo.project.name, {
    project: testInfo.project.name,
    viewport: page.viewportSize(),
    runId: finishedRun.id,
    gates: gates.map((gate) => ({ id: gate.id, status: gate.status })),
    reviewStatus: browserRecord.evidence.evidence.review.status,
    approvedCommitSha: finishedRun.commitSha,
    mergedCommitSha: finishedRun.mergedCommitSha,
    diffSha256: createHash('sha256').update(browserRecord.evidence.evidence.diff).digest('hex'),
    eventTypes,
    transitions,
    mergeAfterApproval: finishedRun.humanApproval !== null,
    passed: true,
  });

  // The project run list reflects the merged run.
  await page.getByRole('link', { name: 'Back to project' }).click();
  await openProjectRuns(page);
  await expect(page.locator('.run-list')).toContainText('merged');

  expect(cspViolations, `the browser blocked styles or other resources:\n${cspViolations.join('\n')}`).toEqual([]);
});
