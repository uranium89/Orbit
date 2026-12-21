import { expect, type Page } from '@playwright/test';

const CSP_VIOLATION = /content security policy/i;

/**
 * Collects browser Content-Security-Policy violation errors for the lifetime of
 * the page. Radix components position their popovers with inline styles, so a
 * CSP that blocks those styles leaves the DOM intact but silently misplaces
 * every menu and dialog.
 */
export function watchCspViolations(page: Page): string[] {
  const violations: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error' && CSP_VIOLATION.test(message.text())) violations.push(message.text());
  });
  return violations;
}

/**
 * Asserts that the compiled Tailwind stylesheet actually reached the page and
 * that shadcn-style primitives received their computed design tokens. These are
 * computed-style/layout checks, not DOM-presence checks: if the CSS asset is
 * blocked the elements still exist but fall back to native controls.
 */
export async function expectUiStyled(page: Page, label: string): Promise<void> {
  await expect(page.locator('body'), `${label}: base font family`).toHaveCSS('font-family', /system-ui/);

  const tokens = await page.evaluate(() => {
    const root = getComputedStyle(document.documentElement);
    const sheetRuleCounts = [...document.styleSheets].map((sheet) => {
      try {
        return sheet.cssRules.length;
      } catch {
        return -1;
      }
    });
    return {
      radius: root.getPropertyValue('--radius').trim(),
      primary: root.getPropertyValue('--primary').trim(),
      background: root.backgroundColor,
      sheetRuleCounts,
    };
  });
  expect(Number.parseFloat(tokens.radius), `${label}: --radius design token is applied`).toBe(0.75);
  expect(tokens.primary, `${label}: --primary design token is applied`).not.toBe('');
  expect(tokens.background, `${label}: canvas background is painted`).not.toBe('rgba(0, 0, 0, 0)');
  expect(
    tokens.sheetRuleCounts.some((count) => count > 10),
    `${label}: the compiled Tailwind stylesheet is loaded (rules per sheet: ${tokens.sheetRuleCounts.join(', ')})`,
  ).toBe(true);

  const submit = page.locator('button[type="submit"]').first();
  if ((await submit.count()) > 0) {
    await expect(submit, `${label}: button height`).toHaveCSS('height', '36px');
    await expect(submit, `${label}: button radius`).toHaveCSS('border-radius', '10px');
  }

  const card = page.locator('[data-slot="card"]').first();
  if ((await card.count()) > 0) {
    await expect(card, `${label}: card radius`).toHaveCSS('border-radius', '16px');
  }
}
