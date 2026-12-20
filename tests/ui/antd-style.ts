import { expect, type Page } from '@playwright/test';

const CSP_VIOLATION = /content security policy/i;

/**
 * Collects browser Content-Security-Policy violation errors for the lifetime of
 * the page. Ant Design 6 applies its CSS-in-JS at runtime, so a CSP that blocks
 * inline styles leaves the DOM intact but silently drops every visual rule.
 */
export function watchCspViolations(page: Page): string[] {
  const violations: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error' && CSP_VIOLATION.test(message.text())) violations.push(message.text());
  });
  return violations;
}

/**
 * Asserts that representative Ant Design components actually received their
 * runtime CSS. These are computed-style/layout checks, not DOM-presence checks:
 * with the styles blocked the elements still exist but fall back to the native
 * browser controls (Times New Roman, grey system button, zero-radius inputs).
 */
export async function expectAntdStyled(page: Page, label: string): Promise<void> {
  const root = page.locator('.ant-app').first();
  await expect(root, `${label}: Ant Design root font family`).toHaveCSS('font-family', /system-ui/);

  const primary = page.locator('.ant-btn-primary').first();
  await expect(primary, `${label}: primary button is rendered`).toBeVisible();
  await expect(primary, `${label}: primary button uses the Orbit primary color`).toHaveCSS('background-color', 'rgb(31, 95, 191)');
  await expect(primary, `${label}: primary button uses the theme radius`).toHaveCSS('border-radius', '8px');
  await expect(primary, `${label}: primary button uses the theme control height`).toHaveCSS('height', '36px');

  const cardBody = page.locator('.ant-card-body').first();
  await expect(cardBody, `${label}: card body uses the theme padding`).toHaveCSS('padding', '20px');
}
