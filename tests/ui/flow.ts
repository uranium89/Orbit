import { expect, type Locator, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Local Compose credentials come from the gitignored .env file. CI injects the
 * same variables into the environment; no credential is ever hardcoded here.
 */
function readDotEnv(): Record<string, string> {
  try {
    const values: Record<string, string> = {};
    for (const line of readFileSync(resolve(process.cwd(), '.env'), 'utf8').split('\n')) {
      const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
      if (!match) continue;
      const [, key, rawValue] = match;
      if (key && rawValue !== undefined && rawValue !== '') values[key] = rawValue.replace(/^['"]|['"]$/g, '');
    }
    return values;
  } catch {
    return {};
  }
}

const dotEnv = readDotEnv();

export const adminEmail = process.env.ORBIT_ADMIN_EMAIL ?? dotEnv.ORBIT_ADMIN_EMAIL ?? 'admin@example.com';
export const adminPassword = process.env.ORBIT_ADMIN_PASSWORD ?? dotEnv.ORBIT_ADMIN_PASSWORD;
export const webPort = process.env.ORBIT_HTTP_PORT ?? dotEnv.ORBIT_HTTP_PORT ?? '8080';

export function uniqueName(prefix: string): string {
  return `${prefix} ${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function requirePassword(): string {
  if (!adminPassword) throw new Error('Set ORBIT_ADMIN_PASSWORD (or put it in .env) before running browser tests.');
  return adminPassword;
}

export async function login(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByLabel('Email').fill(adminEmail);
  await page.getByLabel('Password').fill(requirePassword());

  const projectsHeading = page.getByRole('heading', { name: 'Projects', level: 1 });
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await page.getByRole('button', { name: 'Sign in' }).click();
    try {
      await projectsHeading.waitFor({ state: 'visible', timeout: 10_000 });
      return;
    } catch {
      // The API rate-limits logins per address (5/minute), so a suite that logs
      // in repeatedly can be throttled. The alert text is generic, so wait out
      // the documented window unconditionally and try again.
      await page.waitForTimeout(61_000);
    }
  }
  await expect(projectsHeading).toBeVisible();
}

export async function createProject(page: Page, name: string): Promise<string> {
  await page.goto('/#/projects');
  // The create dialog is opened by the contextual action.
  await page.getByRole('button', { name: 'New project' }).click();
  await page.getByLabel('New project').fill(name);
  await page.getByRole('button', { name: 'Create project' }).click();
  await page
    .getByRole('link', { name: new RegExp(name) })
    .first()
    .click();
  await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible();
  const projectId = /#\/projects\/([0-9a-f-]{36})/.exec(page.url())?.[1];
  if (!projectId) throw new Error(`Project overview URL does not carry a project id: ${page.url()}`);
  return projectId;
}

/**
 * Resolves with the first affordance whose semantic locator is visible, polling
 * until the deadline. A one-shot isVisible() is not enough: a just-closed menu
 * (or any modal overlay) keeps the rest of the page aria-hidden for a few
 * frames, so a role query legitimately resolves to nothing at that instant.
 */
async function waitForFirstVisible<A>(page: Page, candidates: ReadonlyArray<{ affordance: A; locator: Locator }>, timeoutMs = 20_000): Promise<A> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    for (const candidate of candidates) {
      if (await candidate.locator.isVisible().catch(() => false)) return candidate.affordance;
    }
    if (Date.now() >= deadline) {
      throw new Error(`No project navigation affordance became visible within ${timeoutMs}ms.`);
    }
    await page.waitForTimeout(100);
  }
}

/**
 * Moves to a dedicated project work surface. From the overview it follows the
 * card link; from another project page it uses the shell navigation (opening
 * the mobile sheet when that is the visible control).
 */
async function openProjectSection(page: Page, section: 'stories' | 'runs'): Promise<void> {
  const label = section === 'stories' ? 'Stories' : 'Runs';
  const heading = page.getByRole('heading', { name: label, level: 1 });
  if (await heading.isVisible().catch(() => false)) return;

  const cardLink = page.getByRole('link', { name: `Open ${section}` }).first();
  const menu = page.getByRole('button', { name: 'Open navigation menu' });
  const sidebarLink = page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: label, exact: true });

  const affordance = await waitForFirstVisible(page, [
    { affordance: 'card' as const, locator: cardLink },
    { affordance: 'menu' as const, locator: menu },
    { affordance: 'sidebar' as const, locator: sidebarLink },
  ]);

  if (affordance === 'card') {
    await cardLink.click();
  } else if (affordance === 'menu') {
    await menu.click();
    const sheet = page.getByRole('dialog', { name: 'Orbit navigation' });
    await sheet.getByRole('link', { name: label, exact: true }).click();
    await expect(sheet).toBeHidden();
  } else {
    await sidebarLink.click();
  }
  await expect(heading).toBeVisible();
}

export function openProjectStories(page: Page): Promise<void> {
  return openProjectSection(page, 'stories');
}

export function openProjectRuns(page: Page): Promise<void> {
  return openProjectSection(page, 'runs');
}

export async function createStory(page: Page, story: { title: string; description: string; criteria: string }): Promise<void> {
  await openProjectStories(page);
  await page.getByLabel('Title').fill(story.title);
  await page.getByLabel('Description').fill(story.description);
  await page.getByLabel('Acceptance criteria').fill(story.criteria);
  await page.getByRole('button', { name: 'Create story' }).click();
  await expect(page.getByRole('heading', { name: story.title, level: 3 })).toBeVisible();
}

export async function dispatchStory(page: Page, storyTitle: string): Promise<void> {
  const story = page.locator('.story').filter({ hasText: storyTitle });
  await story.getByRole('button', { name: 'Dispatch run' }).click();
  await expect(page.getByRole('heading', { name: /^Run /, level: 1 })).toBeVisible();
}

/** Waits for the fake agent to finish the gates and independent review. */
export async function waitForApproval(page: Page): Promise<void> {
  await expect(page.locator('.run-meta .badge')).toContainText('awaiting approval', { timeout: 150_000 });
}

export async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  // Compare against the layout viewport (clientWidth): on a mobile emulation
  // window.innerWidth grows with the overflowing content, so it would hide the
  // very overflow this check exists to catch.
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, 'page should not scroll horizontally').toBeLessThanOrEqual(1);
}
