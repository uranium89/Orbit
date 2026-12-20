import type { RunEventDto } from '@orbit/contracts';
import { Card, Typography } from 'antd';

import { formatDate } from '../format';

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
    <Card aria-labelledby="timeline-title">
      <Typography.Title level={2} id="timeline-title">
        Timeline
      </Typography.Title>
      {events.length === 0 ? (
        <Typography.Text type="secondary">Waiting for the first event. The worker streams progress here.</Typography.Text>
      ) : (
        <ol className="timeline" aria-live="polite">
          {events.map((event) => {
            const summary = summarize(event);
            return (
              <li key={event.sequence} className="timeline-entry">
                <div className="timeline-head">
                  <Typography.Text strong>{event.type}</Typography.Text>
                  <Typography.Text type="secondary" className="timeline-time">
                    <time dateTime={event.createdAt}>{formatDate(event.createdAt)}</time>
                  </Typography.Text>
                </div>
                {summary && <Typography.Paragraph className="timeline-summary">{summary}</Typography.Paragraph>}
                <details>
                  <summary>Payload</summary>
                  <pre className="payload">{JSON.stringify(event.payload, null, 2)}</pre>
                </details>
              </li>
            );
          })}
        </ol>
      )}
    </Card>
  );
}
