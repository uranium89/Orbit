import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

import { createProject, createStory, dispatchStory, login, uniqueName, waitForApproval } from './flow';

async function expectAccessible(page: Page, label: string): Promise<void> {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  const summary = results.violations
    .map((violation) => `${violation.id} (${violation.impact ?? 'unknown'}): ${violation.help}`)
    .join('\n');
  expect(results.violations, `${label} accessibility violations:\n${summary}`).toEqual([]);
}

test('critical pages have no automated accessibility violations @a11y', async ({ page }) => {
  await page.goto('/');
  await expectAccessible(page, 'login');

  await login(page);
  await expectAccessible(page, 'projects');

  await createProject(page, uniqueName('A11y project'));
  await expectAccessible(page, 'project');

  const storyTitle = uniqueName('A11y story');
  await createStory(page, {
    title: storyTitle,
    description: 'Create deterministic evidence so every run page section can be checked for accessibility.',
    criteria: 'The run reaches approval with gates, review, diff and history rendered.',
  });
  await dispatchStory(page, storyTitle);
  await waitForApproval(page);
  await expectAccessible(page, 'run awaiting approval');
});
