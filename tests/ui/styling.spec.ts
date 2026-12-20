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
test('Ant Design runtime styles apply without CSP violations', async ({ page }) => {
  const cspViolations = watchCspViolations(page);

  await page.goto('/');
  await expectAntdStyled(page, 'login');

  const emailField = page.locator('.ant-input-affix-wrapper').first();
  await expect(emailField, 'login: input wrapper height').toHaveCSS('height', '36px');
  await expect(emailField, 'login: input wrapper radius').toHaveCSS('border-radius', '8px');

  await login(page);
  await expectAntdStyled(page, 'projects');

  await createProject(page, uniqueName('Styled project'));
  await expectAntdStyled(page, 'project');

  expect(cspViolations, `the browser blocked styles or other resources:\n${cspViolations.join('\n')}`).toEqual([]);
});
