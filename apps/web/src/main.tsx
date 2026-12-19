import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';

type Readiness = 'checking' | 'ready' | 'unavailable';

function FoundationStatus() {
  const [readiness, setReadiness] = useState<Readiness>('checking');

  useEffect(() => {
    let active = true;
    async function checkReadiness(): Promise<void> {
      try {
        const response = await fetch('/health/ready');
        const body = await response.json() as { status?: unknown; database?: unknown };
        if (active) setReadiness(response.ok && body.status === 'ready' && body.database === 'connected' ? 'ready' : 'unavailable');
      } catch {
        if (active) setReadiness('unavailable');
      }
    }
    void checkReadiness();
    return () => { active = false; };
  }, []);

  return (
    <main>
      <h1>Orbit</h1>
      <p>Software factory development foundation</p>
      <p role="status">
        {readiness === 'checking' && 'Checking API and PostgreSQL readiness…'}
        {readiness === 'ready' && 'API and PostgreSQL are ready.'}
        {readiness === 'unavailable' && 'The stack is not ready. Check docker compose ps and the service logs.'}
      </p>
    </main>
  );
}

const root = document.getElementById('root');
if (!root) throw new Error('The web root element is missing.');
createRoot(root).render(<FoundationStatus />);
