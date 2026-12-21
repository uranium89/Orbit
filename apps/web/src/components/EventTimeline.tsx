import type { RunEventDto } from '@orbit/contracts';

import { formatDate } from '../format';
import { Card, CardContent, CardHeader, CardTitle } from './ui/card.tsx';

function summarize(event: RunEventDto): string {
  const payload = event.payload;
  if (event.type === 'gate.completed') return `${String(payload.id)} ${String(payload.status)}`;
  if (event.type === 'review.completed') return String(payload.summary ?? payload.status ?? '');
  if (typeof payload.message === 'string') return payload.message;
  if (typeof payload.commitSha === 'string') return payload.commitSha.slice(0, 12);
  return '';
}

/**
 * Event payloads are agent-controlled text. They are rendered as text nodes
 * only, never as markup, and no icon component is used here so the stored-XSS
 * regression can assert the output is inert.
 */
export function EventTimeline({ events }: { events: RunEventDto[] }) {
  return (
    <Card role="region" aria-labelledby="timeline-title">
      <CardHeader>
        <CardTitle>
          <h2 id="timeline-title" className="text-base font-semibold">
            Timeline
          </h2>
        </CardTitle>
      </CardHeader>
      <CardContent>
        {events.length === 0 ? (
          <p className="text-sm text-muted-foreground">Waiting for the first event. The worker streams progress here.</p>
        ) : (
          <ol className="timeline flex list-none flex-col gap-3 p-0" aria-live="polite">
            {events.map((event) => {
              const summary = summarize(event);
              return (
                <li key={event.sequence} className="timeline-entry border-l-2 border-border pl-3">
                  <div className="timeline-head flex flex-wrap items-baseline justify-between gap-1.5">
                    <span className="font-mono text-sm font-medium">{event.type}</span>
                    <span className="timeline-time text-xs text-muted-foreground">
                      <time dateTime={event.createdAt}>{formatDate(event.createdAt)}</time>
                    </span>
                  </div>
                  {summary && <p className="timeline-summary mt-1 text-sm text-muted-foreground">{summary}</p>}
                  <details className="mt-1 text-sm">
                    <summary className="cursor-pointer text-muted-foreground">Payload</summary>
                    <pre className="payload mt-1.5" tabIndex={0}>
                      {JSON.stringify(event.payload, null, 2)}
                    </pre>
                  </details>
                </li>
              );
            })}
          </ol>
        )}
      </CardContent>
    </Card>
  );
}
