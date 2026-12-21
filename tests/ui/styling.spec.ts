import { expect, test } from '@playwright/test';

import { createProject, login, openProjectStories, uniqueName } from './flow';
import { expectUiStyled, watchCspViolations } from './ui-style';

/**
 * Visual regression guard for the Tailwind CSS v4 + shadcn/ui presentation.
 *
 * The functional and axe suites assert behavior and semantics; they still pass
 * when the stylesheet fails to load. This suite asserts computed styles and the
 * browser CSP console, so a style-blocking CSP or a missing CSS asset fails on
 * desktop and mobile.
 */
test('Tailwind and Radix styles apply without CSP violations', async ({ page, isMobile }) => {
  const cspViolations = watchCspViolations(page);

  await page.goto('/');
  await expectUiStyled(page, 'login');

  const emailField = page.getByLabel('Email');
  await expect(emailField, 'login: input height').toHaveCSS('height', '36px');
  await expect(emailField, 'login: input radius').toHaveCSS('border-radius', '10px');

  await login(page);
  await expectUiStyled(page, 'projects');

  // The dashboard shell itself: an inset sidebar on desktop, an explicit menu
  // control on phones.
  if (isMobile) {
    await expect(page.getByRole('button', { name: 'Open navigation menu' })).toBeVisible();
    await expect(page.getByTestId('app-sidebar')).toBeHidden();
  } else {
    const sidebar = page.getByTestId('app-sidebar');
    await expect(sidebar).toHaveCSS('width', '248px');
    await expect(sidebar.locator('> div')).toHaveCSS('border-radius', '16px');
    await expect(page.locator('header').first()).toHaveCSS('height', '56px');
  }

  const projectId = await createProject(page, uniqueName('Styled project'));
  await expectUiStyled(page, 'project overview');

  await openProjectStories(page);
  await expectUiStyled(page, 'stories');

  await page.goto(`/#/projects/${projectId}/runs`);
  await expect(page.getByRole('heading', { name: 'Runs', level: 1 })).toBeVisible();
  await expectUiStyled(page, 'runs');

  expect(cspViolations, `the browser blocked styles or other resources:\n${cspViolations.join('\n')}`).toEqual([]);
});
