import { expect, test } from '@playwright/test';

import { createProject, createStory, dispatchStory, expectNoHorizontalOverflow, login, uniqueName, waitForApproval } from './flow';

test('a person can go from login to an approved and merged run', async ({ page, isMobile }) => {
  await login(page);

  // Keyboard operation: the skip link is the first stop and moves focus to main.
  await page.keyboard.press('Tab');
  const skipLink = page.getByRole('link', { name: 'Skip to main content' });
  await expect(skipLink).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#main-content')).toBeFocused();

  const projectName = uniqueName('Browser project');
  await createProject(page, projectName);

  // Layout stays responsive: one column on phones, two on desktop.
  const columns = await page.locator('.project-grid').evaluate((element) =>
    getComputedStyle(element).gridTemplateColumns.split(' ').filter(Boolean).length,
  );
  expect(columns).toBe(isMobile ? 1 : 2);
  await expectNoHorizontalOverflow(page);

  const storyTitle = uniqueName('Browser story');
  await createStory(page, {
    title: storyTitle,
    description: 'Create a small deterministic implementation with executable evidence for the browser flow.',
    criteria: 'Gates pass, the exact diff is visible, and a human approves before merge.',
  });
  await dispatchStory(page, storyTitle);

  // Monitoring: the live feed is labelled and the run history is readable.
  await expect(page.locator('.connection')).toContainText(/live updates|connecting/i);
  await expect(page.getByRole('heading', { name: 'Timeline' })).toBeVisible();
  await waitForApproval(page);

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
  await expect(mergeButton).toBeDisabled();
  await page.getByRole('checkbox').check();
  await expect(mergeButton).toBeEnabled();
  await mergeButton.click();
  await expect(page.locator('.run-meta .badge')).toHaveText('merged', { timeout: 60_000 });

  // The project run list reflects the merged run.
  await page.getByRole('link', { name: 'Back to project' }).click();
  await expect(page.locator('.run-list')).toContainText('merged');
});
