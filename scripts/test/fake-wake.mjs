// A stand-in wake command for the tests.
//   node fake-wake.mjs <mode> <delay ms> <log file>
// Appends "<id> <stdin matches env>" to the log file, waits, then:
//   reply    runs the reply command with a reply
//   fail     writes to stderr and exits 3
//   noreply  exits 0 without replying
//   hang     never exits on its own
import { spawnSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { splitCommandLine } from 'review-viewer/review-wake.mjs';

const [mode, delay, log] = process.argv.slice(2);
if (!log) process.exit(0); // node --test runs every file in test/; this one does nothing then
let stdin = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (c) => (stdin += c));
process.stdin.on('end', () => {
  const env = process.env;
  const same = stdin === env.REVIEW_QUESTION && JSON.parse(stdin).id === env.REVIEW_QUESTION_ID && process.cwd() === env.REVIEW_SOLUTION_DIR;
  appendFileSync(log, `${env.REVIEW_QUESTION_ID} ${same}\n`);
  setTimeout(() => {
    if (mode === 'reply') {
      const [cmd, ...args] = splitCommandLine(env.REVIEW_REPLY_COMMAND);
      const r = spawnSync(cmd === 'node' ? process.execPath : cmd, [...args, '--text', `Answer to ${env.REVIEW_QUESTION_ID}.`]);
      appendFileSync(log, `${env.REVIEW_QUESTION_ID} end\n`);
      process.exit(r.status);
    }
    if (mode === 'fail') {
      for (let i = 1; i <= 30; i++) process.stderr.write(`trace line ${i}\n`);
      process.stderr.write('SECRET-DETAIL: the session was not found\n');
      process.exit(3);
    }
    if (mode === 'noreply') process.exit(0);
    if (mode === 'hang') setInterval(() => {}, 1000);
  }, Number(delay));
});
