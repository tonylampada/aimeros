#!/usr/bin/env node
// A stand-in for an agent sitting on its own setup, for the setup card's tests: it draws one of the captured
// screens (`fake-setup.js <agent's program name> <fixture>`) and, on Enter, leaves it for a bare prompt, as an
// agent does once it is answered. The program's name is an argument so that the terminal reads as that agent.
const fs = require('fs');
const path = require('path');
const text = fs.readFileSync(path.join(__dirname, process.argv[3] + '.txt'), 'utf8');
const draw = (s) => process.stdout.write('\x1b[2J\x1b[H' + s.replace(/\n/g, '\r\n'));
draw(text);
process.stdin.setRawMode(true);
process.stdin.on('data', (b) => {
  const s = b.toString('utf8');
  if (s.includes('\x03')) process.exit(0);
  if (s.includes('\x12')) return draw(text); // ctrl+r: the setup screen again
  if (/[\r\n]/.test(s)) draw('fake agent\n\nready\n\n> ');
});
