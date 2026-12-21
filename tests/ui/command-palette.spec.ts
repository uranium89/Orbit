import { expect, test } from '@playwright/test';

import { createProject, login, uniqueName } from './flow';

/**
 * The command palette is a keyboard-only surface: Ctrl/Cmd+K opens it, arrows
 * move the active option, Enter runs it and Escape closes it. It only offers
 * real Orbit projects and actions backed by the existing API.
 */
test('the command palette navigates real projects and themes with the keyboard', async ({ page }) => {
  await login(page);

  const projectName = uniqueName('Palette project');
  await createProject(page, projectName);
  await page.goto('/#/projects');

  const palette = page.getByRole('dialog', { name: 'Command palette' });
  const search = palette.getByRole('combobox', { name: 'Search projects and actions' });

  await page.keyboard.press('Control+k');
  await expect(palette).toBeVisible();
  await expect(search).toBeFocused();

  // Typing filters to the real project and Enter opens it.
  await page.keyboard.type(projectName);
  const projectOption = palette.getByRole('option', { name: new RegExp(projectName) });
  await expect(projectOption).toBeVisible();
  await expect(projectOption).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Enter');
  await expect(palette).toBeHidden();
  await expect(page.getByRole('heading', { name: projectName, level: 1 })).toBeVisible();
  await expect(page.getByRole('combobox')).toHaveCount(0);
  // Closing restores focus to the control that opened the palette.
  await expect(page.getByRole('button', { name: /^Search/ })).toBeFocused();

  // Inside a project the palette also reaches its dedicated work surfaces.
  await page.keyboard.press('Control+k');
  await expect(search).toBeFocused();
  await page.keyboard.type('Stories');
  await expect(palette.getByRole('option', { name: 'Stories' })).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(palette).toBeHidden();
  await expect(page.getByRole('heading', { name: 'Stories', level: 1 })).toBeVisible();

  // A query with no real match reports an empty state instead of fake results.
  await page.keyboard.press('Control+k');
  await expect(palette).toBeVisible();
  await expect(search).toBeFocused();
  await page.keyboard.type('zzzz no such orbit project');
  await expect(palette.getByRole('option')).toHaveCount(0);
  await expect(palette.getByText('No matching commands or projects.')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(palette).toBeHidden();

  // Theme commands are real actions: dark persists across a reload.
  await page.keyboard.press('Control+k');
  await expect(search).toBeFocused();
  await page.keyboard.type('dark');
  await page.keyboard.press('Enter');
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe('dark');
  expect(await page.evaluate(() => localStorage.getItem('orbit.theme'))).toBe('dark');
  await page.reload();
  // Wait for the app to mount (and the shortcut listener to exist) before
  // pressing Ctrl+K again; the pre-render theme is already applied.
  await expect(page.getByRole('button', { name: /^Search/ })).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe('dark');

  // System follows the emulated color scheme and is persisted as a preference.
  await page.keyboard.press('Control+k');
  await expect(search).toBeFocused();
  await page.keyboard.type('system');
  await page.keyboard.press('Enter');
  await expect.poll(() => page.evaluate(() => localStorage.getItem('orbit.theme'))).toBe('system');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe('light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe('dark');
});
