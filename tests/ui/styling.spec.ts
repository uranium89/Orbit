import { expect, test } from '@playwright/test';

import { expectAntdStyled, watchCspViolations } from './antd-style';
import { createProject, login, uniqueName } from './flow';

/**
 * Visual regression guard for the Ant Design CSS-in-JS runtime.
 *
 * The functional and axe suites assert behavior and semantics; they still pass
 * when CSP blocks every antd style. This suite asserts computed styles and the
 * browser CSP console, so a style-blocking CSP fails on desktop and mobile.
 */
test('Ant Design runtime styles apply without CSP violations', async ({ page, isMobile }) => {
  const cspViolations = watchCspViolations(page);

  await page.goto('/');
  await expectAntdStyled(page, 'login');

  const emailField = page.locator('.ant-input-affix-wrapper').first();
  await expect(emailField, 'login: input wrapper height').toHaveCSS('height', '36px');
  await expect(emailField, 'login: input wrapper radius').toHaveCSS('border-radius', '8px');

  await login(page);
  await expectAntdStyled(page, 'projects');

  // The dashboard shell itself: a fixed-width sidebar on desktop, an explicit
  // menu control (no squeezed sidebar) on phones.
  if (isMobile) {
    await expect(page.getByRole('button', { name: 'Open navigation menu' })).toBeVisible();
    await expect(page.locator('.ant-layout-sider')).toHaveCount(0);
  } else {
    await expect(page.locator('.ant-layout-sider')).toHaveCSS('width', '248px');
    await expect(page.locator('.ant-layout-sider')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    await expect(page.locator('.ant-layout-header')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  }

  await createProject(page, uniqueName('Styled project'));
  await expectAntdStyled(page, 'project');

  expect(cspViolations, `the browser blocked styles or other resources:\n${cspViolations.join('\n')}`).toEqual([]);
});
