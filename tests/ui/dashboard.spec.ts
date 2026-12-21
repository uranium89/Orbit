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
  await createProject(page, projectName);
  await expectNoHorizontalOverflow(page);
  await expect(page.getByRole('navigation', { name: 'Breadcrumb' }).getByText(projectName)).toBeVisible();
});
