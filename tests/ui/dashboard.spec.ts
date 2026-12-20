import { expect, test } from '@playwright/test';

import { createProject, expectNoHorizontalOverflow, login, uniqueName } from './flow';

/**
 * Dashboard shell behavior: the desktop sidebar, the mobile navigation drawer
 * (including focus return), breadcrumb context and the account dropdown.
 */
test('the dashboard shell adapts between a desktop sidebar and a mobile drawer', async ({ page, isMobile }) => {
  await login(page);
  await expectNoHorizontalOverflow(page);
  await expect(page.locator('.ant-breadcrumb')).toBeVisible();

  const menuButton = page.getByRole('button', { name: 'Open navigation menu' });
  if (isMobile) {
    await expect(menuButton).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Primary' })).toHaveCount(0);

    await menuButton.click();
    const drawer = page.getByRole('dialog', { name: 'Orbit navigation' });
    await expect(drawer).toBeVisible();
    await expect(drawer.getByRole('menuitem', { name: /Projects/ })).toBeVisible();
    // Focus moves into the drawer instead of staying on the page behind it.
    await expect.poll(() => page.evaluate(() => document.activeElement?.closest('.ant-drawer') !== null)).toBe(true);

    await page.keyboard.press('Escape');
    await expect(drawer).toBeHidden();
    // Closing restores focus to the explicit menu control.
    await expect(menuButton).toBeFocused();
  } else {
    await expect(menuButton).toHaveCount(0);
    const sider = page.locator('.ant-layout-sider');
    await expect(sider).toHaveCSS('width', '248px');
    await page.getByRole('button', { name: 'Collapse sidebar' }).click();
    await expect(page.getByRole('button', { name: 'Expand sidebar' })).toBeVisible();
    await expect(sider).toHaveCSS('width', '72px');
    await page.getByRole('button', { name: 'Expand sidebar' }).click();
    await expect(sider).toHaveCSS('width', '248px');
    const primary = page.getByRole('navigation', { name: 'Primary' });
    await expect(primary).toBeVisible();
    await expect(primary.getByRole('menuitem', { name: /Projects/ })).toHaveClass(/ant-menu-item-selected/);
  }

  const account = page.getByRole('button', { name: /^Account menu for/ });
  await account.click();
  const accountMenu = page.locator('.ant-dropdown-menu');
  await expect(accountMenu).toBeVisible();
  await expect(page.getByText('Signed in', { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(accountMenu).toBeHidden();

  // The shell keeps breadcrumb context and stays within the viewport on
  // project pages too.
  const projectName = uniqueName('Shell project');
  await createProject(page, projectName);
  await expectNoHorizontalOverflow(page);
  await expect(page.getByText(projectName).first()).toBeVisible();
});
