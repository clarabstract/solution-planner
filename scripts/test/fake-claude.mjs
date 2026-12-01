// A stand-in for the claude CLI, for wake-claude-code.mjs's tests.
//   node fake-claude.mjs <mode> ...claude arguments
// mode: fork (its --help lists --fork-session), nofork (it doesn't),
// forkfails (lists it, but a --resume run exits 1), echo (a -p run prints
// FAKE_REPLY, with {NONCE} replaced by the prompt's proposal id).
// With -p it prints a reply naming how it was run.
const [mode, ...args] = process.argv.slice(2);
if (!mode) process.exit(0); // node --test runs every file in test/
if (args.includes('--help')) {
  console.log(`Usage: claude [options]\n  -p, --print\n  -r, --resume [value]\n${mode === 'nofork' ? '' : '  --fork-session  When resuming, create a new session ID\n'}`);
  process.exit(0);
}
const resumed = args.includes('--resume');
if (resumed && mode === 'forkfails') {
  console.error('fork failed');
  process.exit(1);
}
if (args.includes('-p')) {
  if (mode === 'echo') {
    // {NONCE} stands for the run's proposal id, which the prompt gives
    const nonce = /where \{id\} is ([0-9a-f]{16})/.exec(args[args.indexOf('-p') + 1])?.[1] ?? 'none';
    console.log(String(process.env.FAKE_REPLY).replaceAll('{NONCE}', nonce));
    process.exit(0);
  }
  console.log(resumed ? `Body from a fork of ${args[args.indexOf('--resume') + 1]}.` : 'Body from a fresh session.');
  process.exit(0);
}
process.exit(1);
