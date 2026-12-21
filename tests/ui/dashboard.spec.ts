import { expect, test } from '@playwright/test';

import { createProject, expectNoHorizontalOverflow, login, uniqueName } from './flow';

/**
 * Dashboard shell behavior: the desktop sidebar, the mobile navigation sheet
 * (including focus return), breadcrumb context and the account dropdown.
 */
test('the dashboard shell adapts between a desktop sidebar and a mobile sheet', async ({ page, isMobile }) => {
  await login(page);
  await expectNoHorizontalOverflow(page);
  await expect(page.getByRole('navigation', { name: 'Breadcrumb' })).toBeVisible();

  const menuButton = page.getByRole('button', { name: 'Open navigation menu' });
  if (isMobile) {
    await expect(menuButton).toBeVisible();
    await expect(page.getByTestId('app-sidebar')).toBeHidden();

    await menuButton.click();
    const sheet = page.getByRole('dialog', { name: 'Orbit navigation' });
    await expect(sheet).toBeVisible();
    await expect(sheet.getByRole('link', { name: /Projects/ })).toBeVisible();
    // Focus moves into the sheet instead of staying on the page behind it.
    await expect.poll(() => page.evaluate(() => document.activeElement?.closest('[data-slot="sheet-content"]') !== null)).toBe(true);

    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
    // Closing restores focus to the explicit menu control.
    await expect(menuButton).toBeFocused();
  } else {
    await expect(menuButton).toBeHidden();
    const sidebar = page.getByTestId('app-sidebar');
    await expect(sidebar).toHaveCSS('width', '248px');
    await page.getByRole('button', { name: 'Collapse sidebar' }).click();
    await expect(page.getByRole('button', { name: 'Expand sidebar' })).toBeVisible();
    await expect(sidebar).toHaveCSS('width', '72px');
    await page.getByRole('button', { name: 'Expand sidebar' }).click();
    await expect(sidebar).toHaveCSS('width', '248px');
    const primary = page.getByRole('navigation', { name: 'Primary' });
    await expect(primary).toBeVisible();
    await expect(primary.getByRole('link', { name: /Projects/ })).toHaveAttribute('aria-current', 'page');
  }

  const account = page.getByRole('button', { name: /^Account menu for/ });
  await account.click();
  const accountMenu = page.getByRole('menu');
  await expect(accountMenu).toBeVisible();
  await expect(page.getByText('Signed in', { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(accountMenu).toBeHidden();

  // The shell keeps breadcrumb context and stays within the viewport on
  // project pages too.
  const projectName = uniqueName('Shell project');
  const projectId = await createProject(page, projectName);
  await expectNoHorizontalOverflow(page);
  const breadcrumb = page.getByRole('navigation', { name: 'Breadcrumb' });
  await expect(breadcrumb.getByText(projectName)).toBeVisible();

  // The overview points at the two work surfaces but no longer bundles them.
  await expect(page.getByRole('heading', { name: 'New story', level: 2 })).toHaveCount(0);
  await expect(page.locator('.run-list')).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Open stories' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Open runs' })).toBeVisible();

  // Navigate to Stories through the shell (sheet on phones, sidebar on desktop).
  if (isMobile) {
    await page.getByRole('button', { name: 'Open navigation menu' }).click();
    const sheet = page.getByRole('dialog', { name: 'Orbit navigation' });
    await expect(sheet).toBeVisible();
    await sheet.getByRole('link', { name: 'Stories', exact: true }).click();
    await expect(sheet).toBeHidden();
  } else {
    const primary = page.getByRole('navigation', { name: 'Primary' });
    await expect(primary.getByRole('link', { name: new RegExp(projectName) })).toHaveAttribute('aria-current', 'page');
    await primary.getByRole('link', { name: 'Stories', exact: true }).click();
  }
  await expect(page.getByRole('heading', { name: 'Stories', level: 1 })).toBeVisible();
  await expect(page.locator('#main-content')).toBeFocused();

  // The selected state follows the dedicated route.
  if (isMobile) {
    await page.getByRole('button', { name: 'Open navigation menu' }).click();
    const sheet = page.getByRole('dialog', { name: 'Orbit navigation' });
    await expect(sheet.getByRole('link', { name: 'Stories', exact: true })).toHaveAttribute('aria-current', 'page');
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
  } else {
    await expect(page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'Stories', exact: true })).toHaveAttribute('aria-current', 'page');
  }

  // Direct load, refresh and bookmark all resolve the new hash routes.
  for (const [section, heading] of [
    ['stories', 'Stories'],
    ['runs', 'Runs'],
  ] as const) {
    await page.goto(`/#/projects/${projectId}/${section}`);
    await expect(page.getByRole('heading', { name: heading, level: 1 })).toBeVisible();
    await page.reload();
    await expect(page.getByRole('heading', { name: heading, level: 1 })).toBeVisible();
  }

  // The breadcrumb walks back up to the overview.
  await page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: projectName }).click();
  await expect(page.getByRole('heading', { name: projectName, level: 1 })).toBeVisible();
});
