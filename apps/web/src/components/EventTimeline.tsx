import type { RunEventDto } from '@orbit/contracts';

import { formatDate } from '../format';

function summarize(event: RunEventDto): string {
  const payload = event.payload;
  if (event.type === 'gate.completed') return `${String(payload.id)} ${String(payload.status)}`;
  if (event.type === 'review.completed') return String(payload.summary ?? payload.status ?? '');
  if (typeof payload.message === 'string') return payload.message;
  if (typeof payload.commitSha === 'string') return payload.commitSha.slice(0, 12);
  return '';
}

export function EventTimeline({ events }: { events: RunEventDto[] }) {
  return (
    <section className="panel" aria-labelledby="timeline-title">
      <h2 id="timeline-title">Timeline</h2>
      {events.length === 0 ? (
        <p className="muted">Waiting for the first event. The worker streams progress here.</p>
      ) : (
        <ol className="timeline" aria-live="polite">
          {events.map((event) => {
            const summary = summarize(event);
            return (
              <li key={event.sequence} className="timeline-entry">
                <div className="timeline-head">
                  <span className="timeline-type">{event.type}</span>
                  <time className="muted" dateTime={event.createdAt}>
                    {formatDate(event.createdAt)}
                  </time>
                </div>
                {summary && <p className="timeline-summary">{summary}</p>}
                <details>
                  <summary>Payload</summary>
                  <pre className="payload">{JSON.stringify(event.payload, null, 2)}</pre>
                </details>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
