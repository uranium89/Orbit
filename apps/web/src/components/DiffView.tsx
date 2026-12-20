import { Typography } from 'antd';

export function DiffView({ diff }: { diff: string }) {
  if (!diff.trim()) return <Typography.Text type="secondary">No diff was captured for this run.</Typography.Text>;
  return (
    <pre className="diff" tabIndex={0} aria-label="Exact diff of the agent change">
      {diff.split('\n').map((line, index) => {
        const kind =
          line.startsWith('+++') || line.startsWith('---')
            ? 'meta'
            : line.startsWith('+')
              ? 'add'
              : line.startsWith('-')
                ? 'remove'
                : line.startsWith('@@')
                  ? 'hunk'
                  : 'context';
        return (
          <span key={index} className={`diff-line diff-${kind}`}>
            {line || ' '}
            {'\n'}
          </span>
        );
      })}
    </pre>
  );
}
