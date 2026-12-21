import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

import { createProject, createStory, dispatchStory, login, openProjectRuns, uniqueName, waitForApproval } from './flow';

/**
 * Axe measures computed colors at the instant it runs. Theme switches and the
 * drawer/palette slide-in use CSS transitions, so analyzing immediately after a
 * change can catch text mid-fade with a temporarily low contrast. Wait for the
 * browser's own animation queue to drain, then poll a computed-color snapshot
 * until two consecutive frames agree, so the analysis only ever sees a settled
 * UI. No fixed sleep is used as the mechanism: the deadline is only a guard
 * against animations that never finish.
 */
async function settleVisuals(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const deadline = performance.now() + 5_000;
    while (performance.now() < deadline) {
      const running = document.documentElement.getAnimations({ subtree: true }).filter((animation) => {
        const state: string = animation.playState;
        if (state !== 'running' && state !== 'pending') return false;
        // Infinite animations (spinners) never finish; their colors are stable anyway.
        return animation.effect?.getComputedTiming().iterations !== Infinity;
      });
      if (running.length === 0) return;
      await Promise.race([Promise.allSettled(running.map((animation) => animation.finished)), new Promise((done) => setTimeout(done, 50))]);
    }
  });

  const snapshot = () =>
    page.evaluate(() => {
      const properties = [
        'color',
        'backgroundColor',
        'borderTopColor',
        'borderRightColor',
        'borderBottomColor',
        'borderLeftColor',
        'outlineColor',
        'textDecorationColor',
        'fill',
        'stroke',
      ];
      const values: string[] = [];
      for (const element of document.querySelectorAll('*')) {
        if (element.getClientRects().length === 0) continue;
        const style = getComputedStyle(element);
        values.push(properties.map((property) => style.getPropertyValue(property)).join('|'));
      }
      return values.join('\n');
    });

  let previous = await snapshot();
  for (let attempt = 0; attempt < 50; attempt += 1) {
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    const current = await snapshot();
    if (current === previous) return;
    previous = current;
  }
}

async function expectAccessible(page: Page, label: string): Promise<void> {
  await settleVisuals(page);
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  const summary = results.violations.map((violation) => `${violation.id} (${violation.impact ?? 'unknown'}): ${violation.help}`).join('\n');
  expect(results.violations, `${label} accessibility violations:\n${summary}`).toEqual([]);
}

test('critical pages have no automated accessibility violations @a11y', async ({ page, isMobile }) => {
  await page.goto('/');
  await expectAccessible(page, 'login');

  await login(page);
  await expectAccessible(page, 'projects');

  if (isMobile) {
    await page.getByRole('button', { name: 'Open navigation menu' }).click();
    await expect(page.getByRole('dialog', { name: 'Orbit navigation' })).toBeVisible();
    await expectAccessible(page, 'navigation drawer');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Orbit navigation' })).toBeHidden();
  }

  await page.keyboard.press('Control+k');
  await expect(page.getByRole('dialog', { name: 'Command palette' })).toBeVisible();
  await expectAccessible(page, 'command palette');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Command palette' })).toBeHidden();

  const setTheme = async (label: 'Light' | 'Dark'): Promise<void> => {
    await page.getByRole('button', { name: /^Theme:/ }).click();
    await page.getByRole('menuitem', { name: `${label} theme` }).click();
    await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe(label.toLowerCase());
  };

  const projectId = await createProject(page, uniqueName('A11y project'));
  await expectAccessible(page, 'project overview');

  // The same pages must stay readable in the dark theme, not only in light.
  await setTheme('Dark');
  await expectAccessible(page, 'project overview dark');
  await setTheme('Light');

  const storyTitle = uniqueName('A11y story');
  await createStory(page, {
    title: storyTitle,
    description: 'Create deterministic evidence so every run page section can be checked for accessibility.',
    criteria: 'The run reaches approval with gates, review, diff and history rendered.',
  });
  await expectAccessible(page, 'stories');
  await setTheme('Dark');
  await expectAccessible(page, 'stories dark');
  await setTheme('Light');

  await openProjectRuns(page);
  await expectAccessible(page, 'runs');
  await setTheme('Dark');
  await expectAccessible(page, 'runs dark');
  await setTheme('Light');

  // Back to the stories surface to dispatch the run under test.
  await page.goto(`/#/projects/${projectId}/stories`);
  await expect(page.getByRole('heading', { name: 'Stories', level: 1 })).toBeVisible();
  await dispatchStory(page, storyTitle);
  await waitForApproval(page);
  await expectAccessible(page, 'run awaiting approval');
});
