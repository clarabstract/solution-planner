// A stand-in for the claude CLI that speaks stream-json, for the warm
// answerer's tests.
//   node fake-claude-stream.mjs <script.json> <log.jsonl> ...claude arguments
// With --input-format stream-json it answers one turn per input line, as the
// real one does: a system init line, an assistant message, a result. Without
// it, a -p run prints the script's `oneshot` text. Closing stdin ends it.
// The script, read again for each turn (turn numbers count every turn in the
// log, across processes):
//   replies       texts by turn ({NONCE}: the turn's proposal id, {PREV_NONCE}:
//                 the one before it, {N}: the turn number); the last repeats
//   oneshot       what a one-shot run prints
//   tools, permissionMode   what the init line says
//   dieAt, hangAt, errorAt, toolUseAt, noInitAt   turn numbers to misbehave on
//   delayMs       wait before answering; context, cost: usage to report
// The log gets one JSON line per event: start, turn, exit, oneshot.
import { appendFileSync, existsSync, readFileSync } from 'node:fs';

const [scriptFile, logFile, ...args] = process.argv.slice(2);
if (!logFile) process.exit(0); // node --test runs every file in test/
const script = () => JSON.parse(readFileSync(scriptFile, 'utf8'));
const log = (ev) => appendFileSync(logFile, `${JSON.stringify({ ...ev, pid: process.pid })}\n`);
const events = () => (existsSync(logFile) ? readFileSync(logFile, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
const out = (m) => process.stdout.write(`${JSON.stringify(m)}\n`);
const argOf = (f) => args[args.indexOf(f) + 1];

if (!args.includes('--input-format')) {
  const s = script();
  const p = args[args.indexOf('-p') + 1] ?? '';
  const nonce = /where \{id\} is ([0-9a-f]{16})/.exec(p)?.[1] ?? 'none';
  log({ ev: 'oneshot', args });
  console.log(String(s.oneshot ?? 'Body from a one-shot session.').replaceAll('{NONCE}', nonce));
  process.exit(0);
}

log({ ev: 'start', args });
let buf = '';
let queue = Promise.resolve();
process.stdin.setEncoding('utf8');
process.stdin.on('data', (c) => {
  buf += c;
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i);
    buf = buf.slice(i + 1);
    if (line.trim()) queue = queue.then(() => turn(JSON.parse(line)));
  }
});
process.stdin.on('end', () => queue.then(() => {
  log({ ev: 'exit' });
  process.exit(0);
}));

let cost = 0;
async function turn(msg) {
  const s = script();
  const before = events().filter((e) => e.ev === 'turn');
  const n = before.length + 1;
  const content = msg.message.content;
  const nonce = /\{id\} in the proposal block is ([0-9a-f]{16})/.exec(content)?.[1] ?? 'none';
  log({ ev: 'turn', n, nonce, content });
  if (s.dieAt === n) process.exit(1);
  if (s.hangAt === n) return new Promise(() => {});
  if (s.noInitAt !== n) out({ type: 'system', subtype: 'init', tools: s.tools ?? ['Glob', 'Grep', 'Read'], permissionMode: s.permissionMode ?? 'dontAsk', mcp_servers: [], model: argOf('--model') });
  const usage = { input_tokens: 10, cache_creation_input_tokens: 0, cache_read_input_tokens: s.context ?? 1000, output_tokens: 20 };
  if (s.toolUseAt === n) out({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Write', input: { file_path: 'x' } }], usage } });
  if (s.delayMs) await new Promise((r) => setTimeout(r, s.delayMs));
  const replies = s.replies ?? ['Answer {N}.'];
  const text = String(replies[Math.min(n, replies.length) - 1])
    .replaceAll('{NONCE}', nonce)
    .replaceAll('{PREV_NONCE}', before.at(-1)?.nonce ?? 'none')
    .replaceAll('{N}', String(n));
  out({ type: 'assistant', message: { content: [{ type: 'text', text }], usage } });
  cost += s.cost ?? 0.01;
  if (s.errorAt === n) out({ type: 'result', subtype: 'error_during_execution', is_error: true, total_cost_usd: cost });
  else out({ type: 'result', subtype: 'success', is_error: false, result: text, usage, total_cost_usd: cost });
}
