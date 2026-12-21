import { expect, test } from '@playwright/test';

import { createProject, createStory, expectNoHorizontalOverflow, login, uniqueName } from './flow';

/**
 * Stored-XSS browser regression: hostile project/story text is persisted through
 * the real API and rendered by the real UI. It must appear as text and must
 * never create executable elements or run the marker assignment.
 */
test('stored project and story content renders as inert text', async ({ page }) => {
  await login(page);

  const marker = uniqueName('xss');
  const payload = (kind: string) => `<${kind} onload=window.__orbitXss='${marker}'>`;
  const projectName = `<img src=x onerror=window.__orbitXss='${marker}'>`;
  const storyTitle = `<script>window.__orbitXss='${marker}'</script>`;
  const storyDescription = `Stored payload ${payload('img')} must stay text.`;
  const storyCriteria = `Stored payload ${payload('svg')} must stay text.`;

  await createProject(page, projectName);
  // Hostile text is arbitrary length: it must stay inside the layout instead of
  // widening the viewport, which would also break pointer targeting.
  await expectNoHorizontalOverflow(page);
  await createStory(page, { title: storyTitle, description: storyDescription, criteria: storyCriteria });
  await expectNoHorizontalOverflow(page);

  await expect(page.getByRole('heading', { name: 'Stories', level: 1 })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: projectName })).toBeVisible();
  await expect(page.getByRole('heading', { name: storyTitle, level: 3 })).toBeVisible();
  await expect(page.locator('img[src="x"]')).toHaveCount(0);
  await expect(page.locator('script', { hasText: '__orbitXss' })).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { __orbitXss?: string }).__orbitXss)).toBeUndefined();

  // The command palette renders the same hostile project name as inert text.
  await page.keyboard.press('Control+k');
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  await expect(palette).toBeVisible();
  await page.keyboard.type('img src=x');
  await expect(palette.getByRole('option').first()).toContainText('<img src=x');
  await expect(page.locator('img[src="x"]')).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { __orbitXss?: string }).__orbitXss)).toBeUndefined();
  await page.keyboard.press('Escape');
});
