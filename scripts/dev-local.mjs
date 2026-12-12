import { spawn } from 'node:child_process';

const isWin = process.platform === 'win32';
const npmCmd = isWin ? 'npm.cmd' : 'npm';

function run(label, args) {
  const child = spawn(npmCmd, args, {
    stdio: ['ignore', 'inherit', 'inherit'],
    shell: isWin,
  });
  child.on('exit', (code) => {
    if (code && code !== 0) {
      console.error(`[${label}] exited with code ${code}`);
    }
  });
  return child;
}

console.log('Building @irongrid/shared...');
const buildShared = spawn(npmCmd, ['run', 'build:shared'], {
  stdio: 'inherit',
  shell: isWin,
});

buildShared.on('exit', (code) => {
  if (code !== 0) {
    process.exit(code ?? 1);
  }
  console.log('\nStarting IronGrid Local Dev:');
  console.log('  - Game Server: http://127.0.0.1:8080 (WS /ws)');
  console.log('  - 3D Client:   http://localhost:5173\n');

  const server = run('game-server', ['run', 'dev:server']);
  const client = run('client', ['run', 'dev:client']);

  const shutdown = () => {
    server.kill();
    client.kill();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
});
