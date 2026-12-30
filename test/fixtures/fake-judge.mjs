// A stand-in for llama-server in test/judge-server.test.ts: listens on the Unix socket given, says
// /health is 503 for READY_MS then 200, and answers POST /completion with what it was sent and how
// many requests this process has had. MODE: "ok", "exit" (exits at once with code 3), "hang" (never
// ready), "stall" (ready, but a POST never answers), "crash" (exits on the first POST).
import { createServer } from 'node:http';
import { writeFileSync } from 'node:fs';

const [socket, mode = 'ok', readyMs = '0', pidFile] = process.argv.slice(2);
if (pidFile) writeFileSync(pidFile, `${process.pid}\n`, { flag: 'a' });
if (mode === 'exit') process.exit(3);
const born = Date.now();
let count = 0;
createServer((req, res) => {
  const parts = [];
  req.on('data', (c) => parts.push(c));
  req.on('end', () => {
    if (req.url === '/health') {
      const ready = mode !== 'hang' && Date.now() - born >= Number(readyMs);
      res.writeHead(ready ? 200 : 503).end(ready ? '{"status":"ok"}' : '{"status":"loading"}');
      return;
    }
    if (mode === 'crash') process.exit(4);
    if (mode === 'stall') return;
    count++;
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ got: JSON.parse(Buffer.concat(parts).toString() || 'null'), count, pid: process.pid }));
  });
}).listen(socket);
process.on('SIGTERM', () => process.exit(0));
