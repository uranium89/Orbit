// @vitest-environment jsdom
import { createElement } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { DiffView } from '../../apps/web/src/components/DiffView';
import { EventTimeline } from '../../apps/web/src/components/EventTimeline';

const payloads = [
  '<img src=x onerror="window.__orbitXss=1">',
  '<script>window.__orbitXss=1</script>',
  '"><svg onload="window.__orbitXss=1">',
  '<a href="javascript:window.__orbitXss=1">click</a>',
];

afterEach(() => {
  cleanup();
  delete (window as unknown as { __orbitXss?: number }).__orbitXss;
});

function expectInert(container: HTMLElement): void {
  expect(container.querySelector('script')).toBeNull();
  expect(container.querySelector('img')).toBeNull();
  expect(container.querySelector('svg')).toBeNull();
  expect(container.querySelector('iframe')).toBeNull();
  expect((window as unknown as { __orbitXss?: number }).__orbitXss).toBeUndefined();
}

describe('stored XSS regression for agent and user-controlled text', () => {
  it('renders event payloads as escaped text in the timeline', () => {
    const events = payloads.map((payload, index) => ({
      sequence: index + 1,
      runId: '00000000-0000-4000-8000-000000000000',
      type: 'agent.message',
      payload: { message: payload, raw: payload },
      createdAt: '2025-01-01T00:00:00.000Z',
    }));
    const { container } = render(createElement(EventTimeline, { events }));
    for (const payload of payloads) expect(screen.getAllByText(payload).length).toBeGreaterThan(0);
    expectInert(container);
  });

  it('renders diff lines as escaped text, never as markup', () => {
    const diff = payloads.map((payload) => `+${payload}`).join('\n');
    const { container } = render(createElement(DiffView, { diff }));
    for (const payload of payloads) expect(container.textContent).toContain(payload);
    expectInert(container);
  });
});
