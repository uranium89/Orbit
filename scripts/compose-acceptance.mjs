import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

/**
 * One-command deployment verification against the Compose stack:
 * bring the stack up (unless already running), smoke it, then run the API
 * acceptance flow and the read-only performance scenario.
 */
async function run(command, args) {
  await new Promise((resolveRun, reject) => {
    const child = spawn(command, args, { stdio: 'inherit' });
    child.once('error', reject);
    child.once('exit', (code) => (code === 0 ? resolveRun() : reject(new Error(`${command} ${args.join(' ')} exited with ${code}`))));
  });
}

if (process.env.ORBIT_SKIP_COMPOSE_UP !== '1') {
  console.log('Starting the Compose stack (docker compose up --build -d)...');
  const { stdout } = await execFileAsync('docker', ['compose', 'up', '--build', '-d'], { maxBuffer: 64 * 1024 * 1024 });
  if (stdout.trim()) console.log(stdout.trim());
}

await run(process.execPath, ['scripts/smoke.mjs']);
await run(process.execPath, ['scripts/acceptance.mjs']);
await run(process.execPath, ['scripts/performance.mjs']);
console.log('\nCompose acceptance passed: smoke, API acceptance and performance.');
