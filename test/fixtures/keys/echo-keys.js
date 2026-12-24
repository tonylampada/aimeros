#!/usr/bin/env node
// A stand-in program for the keyboard tests: it prints the bytes it is sent, in hex, one line per read.
// A test runs it as the terminal's own program (boot's `argv`), so nothing is typed into a shell.
process.stdin.setRawMode(true);
process.stdout.write('echo-keys ready\r\n');
process.stdin.on('data', (b) => {
  if (b.includes(0x04)) process.exit(0); // ctrl+d
  process.stdout.write('got ' + [...b].map((x) => x.toString(16).padStart(2, '0')).join(' ') + '\r\n');
});
