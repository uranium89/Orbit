import { expect, test } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';

import { createProject, createStory, dispatchStory, login, openProjectRuns, uniqueName, waitForApproval } from './flow';

/**
 * Regenerates the documented after screenshots for the Tailwind + shadcn/ui redesign.
 * It is opt-in because it drives the whole workflow once per Playwright project:
 *
 *   ORBIT_CAPTURE_SCREENSHOTS=1 npx playwright test tests/ui/screenshots.spec.ts
 *
 * Output: reports/ui-redesign/after/{desktop|mobile}-*.png (reports/ is gitignored).
 */
const capture = process.env.ORBIT_CAPTURE_SCREENSHOTS === '1';
const directory = resolve(process.cwd(), 'reports/ui-redesign/after');

test.skip(!capture, 'Set ORBIT_CAPTURE_SCREENSHOTS=1 to regenerate the after screenshots.');

test('captures the redesigned pages', async ({ page, isMobile }, testInfo) => {
  const prefix = testInfo.project.name === 'chromium-mobile' ? 'mobile' : 'desktop';
  const shot = async (name: string): Promise<void> => {
    await mkdir(directory, { recursive: true });
    await page.screenshot({ path: resolve(directory, `${prefix}-${name}.png`), fullPage: true });
  };

  const setTheme = async (label: 'Light' | 'Dark'): Promise<void> => {
    await page.getByRole('button', { name: /^Theme:/ }).click();
    await page.getByRole('menuitem', { name: `${label} theme` }).click();
    await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe(label.toLowerCase());
    await expect(page.getByRole('menu')).toBeHidden();
  };

  await page.goto('/');
  await shot('login');

  await login(page);
  await shot('projects');

  // The command palette is a real navigation surface, not a mock search box.
  await page.keyboard.press('Control+k');
  await expect(page.getByRole('dialog', { name: 'Command palette' })).toBeVisible();
  await shot('command-palette');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Command palette' })).toBeHidden();

  await setTheme('Dark');
  await shot('projects-dark');
  await setTheme('Light');

  if (isMobile) {
    await page.getByRole('button', { name: 'Open navigation menu' }).click();
    await expect(page.getByRole('dialog', { name: 'Orbit navigation' })).toBeVisible();
    await shot('navigation-drawer');
    await page.keyboard.press('Escape');
  }

  await createProject(page, uniqueName('Screenshot project'));
  await shot('project-overview');
  await setTheme('Dark');
  await shot('project-overview-dark');
  await setTheme('Light');

  const storyTitle = uniqueName('Screenshot story');
  await createStory(page, {
    title: storyTitle,
    description: 'Create deterministic evidence so the redesigned run page can be captured.',
    criteria: 'Gates pass, review approves, and the run waits for a human approval.',
  });
  await shot('project-stories');
  await setTheme('Dark');
  await shot('project-stories-dark');
  await setTheme('Light');

  await dispatchStory(page, storyTitle);
  await waitForApproval(page);
  await shot('run-awaiting-approval');
  await setTheme('Dark');
  await shot('run-awaiting-approval-dark');
  await setTheme('Light');

  await page.getByRole('button', { name: /^Approve commit/ }).click();
  await page.getByRole('button', { name: 'Merge and push approved commit' }).click();
  const mergeDialog = page.getByRole('dialog', { name: 'Merge this commit?' });
  await expect(mergeDialog).toBeVisible();
  await mergeDialog.getByRole('checkbox').check();
  await shot('run-approved-confirm');
  await page.keyboard.press('Escape');
  await expect(mergeDialog).toBeHidden();

  // The runs page with real history, reached through the overview card.
  await page.getByRole('link', { name: 'Back to project' }).click();
  await openProjectRuns(page);
  await shot('project-runs');
  await setTheme('Dark');
  await shot('project-runs-dark');
  await setTheme('Light');
});
