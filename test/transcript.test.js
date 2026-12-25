const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Transcript, unwrapHc, chatMeta, pickCodexRollout, codexContextPct, agentKind, windowTitle } = require('../lib/transcript');

const tmp = (lines) => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'aimeros-')), 't.jsonl');
  fs.writeFileSync(f, lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
  return f;
};

test('claude: messages, tool call joined with its result, partial lines wait', () => {
  const f = tmp([
    { type: 'user', uuid: 'u1', message: { role: 'user', content: 'hi' } },
    { type: 'assistant', uuid: 'a1', message: { content: [{ type: 'tool_use', id: 'tu1', name: 'Bash', input: { command: 'ls -la' } }] } },
    { type: 'user', uuid: 'u2', message: { content: [{ type: 'tool_result', tool_use_id: 'tu1', content: 'file.txt' }] } },
    { type: 'assistant', uuid: 'a2', message: { content: [{ type: 'text', text: 'done' }] } },
  ]);
  const tr = new Transcript(f, 'claude-code');
  tr.poll();
  assert.deepStrictEqual(tr.items.map((i) => [i.role, i.text || i.summary]), [['user', 'hi'], ['tool', 'ls -la'], ['assistant', 'done']]);
  assert.strictEqual(tr.items[1].output, 'file.txt');
  fs.appendFileSync(f, '{"type":"user","uuid":"u3","message":{"content":"half');
  assert.deepStrictEqual(tr.poll(), []);
  fs.appendFileSync(f, '"}}\n');
  assert.strictEqual(tr.poll()[0].text, 'half');
});

test('codex: user/assistant messages and function calls', () => {
  const f = tmp([
    { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '# AGENTS.md instructions' }] } },
    { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'fix it' }] } },
    { type: 'response_item', payload: { type: 'function_call', name: 'shell', arguments: '{"command":"make"}', call_id: 'c1' } },
    { type: 'response_item', payload: { type: 'function_call_output', call_id: 'c1', output: 'ok' } },
    { type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'fixed' }] } },
  ]);
  const tr = new Transcript(f, 'codex');
  tr.poll();
  assert.deepStrictEqual(tr.items.map((i) => i.role), ['meta', 'user', 'tool', 'assistant']);
  assert.strictEqual(tr.items[2].summary, 'make');
  assert.strictEqual(tr.items[2].output, 'ok');
});

test('<hc from> wrappers are stripped and the sender kept', () => {
  assert.deepStrictEqual(unwrapHc('<hc from="t4b">run the tests</hc>'), { from: 't4b', text: 'run the tests' });
  assert.deepStrictEqual(unwrapHc('plain <hc> mention'), { from: null, text: 'plain <hc> mention' });
  const f = tmp([
    { type: 'user', uuid: 'u1', message: { content: '<hc from="t7 review">Two bugs\nin x.rs</hc>' } },
    { type: 'user', uuid: 'u2', message: { content: [{ type: 'text', text: '<hc from="t3s">hi</hc>' }] } },
  ]);
  const tr = new Transcript(f, 'claude-code');
  tr.poll();
  assert.deepStrictEqual(tr.items.map((i) => [i.role, i.from, i.text]), [['user', 't7 review', 'Two bugs\nin x.rs'], ['user', 't3s', 'hi']]);
});

test('compaction becomes one divider event carrying its summary; notices are events', () => {
  const f = tmp([
    { type: 'assistant', uuid: 'a1', message: { content: [{ type: 'text', text: 'before' }] } },
    { type: 'system', subtype: 'compact_boundary', uuid: 'c1', content: 'Conversation compacted', compactMetadata: { trigger: 'auto', preTokens: 200034 }, timestamp: '2026-11-26T23:47:38.012Z' },
    { type: 'user', uuid: 'u1', isCompactSummary: true, message: { content: 'This session is being continued… summary here' } },
    { type: 'system', subtype: 'informational', uuid: 'i1', content: 'Compacted while idle' },
    { type: 'system', subtype: 'turn_duration', uuid: 'd1', durationMs: 5 },
  ]);
  const tr = new Transcript(f, 'claude-code');
  tr.poll();
  assert.deepStrictEqual(tr.items.map((i) => [i.role, i.kind || '']), [['assistant', ''], ['event', 'compact'], ['event', 'info']]);
  assert.match(tr.items[1].summary, /summary here/);
  assert.strictEqual(tr.items[1].trigger, 'auto');
});

test('usage → context %: latest assistant usage against the model window', () => {
  const f = tmp([
    { type: 'assistant', uuid: 'a1', message: { model: 'claude-opus-5-5', usage: { input_tokens: 10, cache_read_input_tokens: 1000, output_tokens: 5 }, content: [] } },
    { type: 'assistant', uuid: 'a2', message: { model: 'claude-opus-5-5', usage: { input_tokens: 2, cache_creation_input_tokens: 26279, cache_read_input_tokens: 18926, output_tokens: 193 }, content: [] } },
  ]);
  const tr = new Transcript(f, 'claude-code');
  tr.poll();
  assert.strictEqual(tr.meta.tokens, 45400);
  assert.deepStrictEqual(chatMeta(tr.meta, 'claude-code', ['claude', '--effort', 'medium']), { model: 'Opus 5.5', kind: 'claude-code', effort: 'Medium', tokens: 45400, window: 1000000, pct: 4.5, title: null });
  assert.strictEqual(chatMeta({ model: 'claude-sonnet-4-5', tokens: 45400 }, 'claude-code', []).pct, 22.7);
  assert.strictEqual(chatMeta({ model: 'claude-sonnet-4-5', tokens: 45400 }, 'claude-code', ['claude', '--model', 'claude-sonnet-4-5[1m]']).pct, 4.5);
  // codex reports its own window
  const g = tmp([
    { type: 'turn_context', payload: { model: 'gpt-6-astra', effort: 'medium' } },
    { type: 'event_msg', payload: { type: 'token_count', info: { last_token_usage: { input_tokens: 129200, output_tokens: 0 }, model_context_window: 258400 } } },
  ]);
  const cx = new Transcript(g, 'codex');
  cx.poll();
  assert.deepStrictEqual(chatMeta(cx.meta, 'codex'), { model: 'gpt-6-astra', kind: 'codex', effort: 'Medium', tokens: 129200, window: 258400, pct: 47.6, title: null });
});

test('codex: the main thread rollout wins over the auto-review (guardian) sub-session', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aimeros-'));
  const w = (name, meta, mtime) => {
    const f = path.join(dir, name);
    fs.writeFileSync(f, JSON.stringify({ type: 'session_meta', payload: { base_instructions: { text: 'x'.repeat(100000) }, ...meta } }) + '\n');
    fs.utimesSync(f, mtime, mtime);
    return f;
  };
  const main = w('rollout-a.jsonl', { id: 'A', cwd: '/w', originator: 'codex-tui', source: 'vscode', thread_source: 'user' }, 1000);
  // The guardian's rollout is opened later and written last; codex lists it first among its fds.
  const guard = w('rollout-b.jsonl', { id: 'B', parent_thread_id: 'A', cwd: '/w', originator: 'codex-tui', source: { subagent: { other: 'guardian' } }, thread_source: 'guardian_review' }, 2000);
  const other = w('rollout-c.jsonl', { id: 'C', cwd: '/elsewhere', source: 'cli' }, 3000);
  assert.strictEqual(pickCodexRollout([guard, main], '/w'), main);
  assert.strictEqual(pickCodexRollout([guard, other, main], '/w'), main);
  assert.strictEqual(pickCodexRollout([guard], '/w'), null);
  assert.strictEqual(pickCodexRollout([guard, other], '/w', true), null);
});

test('codex: model and effort follow the latest turn_context; a change becomes a notice', () => {
  const f = tmp([
    { type: 'turn_context', ordinal: 1, payload: { model: 'gpt-6-astra', effort: 'medium' } },
    { type: 'event_msg', payload: { type: 'raw_response_completed', guardian: { model: 'codex-auto-review' } } },
    { type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'hi' }] } },
    { type: 'turn_context', ordinal: 5, payload: { model: 'gpt-6.3-astra', effort: 'medium' } },
    { type: 'turn_context', ordinal: 9, payload: { model: 'gpt-6.3-astra', effort: 'high' } },
  ]);
  // `/model` confirmed mid-session: thread_settings_applied comes before the next turn_context.
  const g = tmp([
    { type: 'session_meta', payload: { id: 'T1' } },
    { type: 'turn_context', ordinal: 1, payload: { model: 'gpt-6.3-astra', effort: 'medium' } },
    { type: 'event_msg', ordinal: 2, payload: { type: 'thread_settings_applied', thread_id: 'G9', thread_settings: { model: 'codex-auto-review', reasoning_effort: 'low' } } },
    { type: 'event_msg', ordinal: 3, payload: { type: 'thread_settings_applied', thread_id: 'T1', thread_settings: { model: 'gpt-6-astra', reasoning_effort: 'high' } } },
  ]);
  const gx = new Transcript(g, 'codex');
  gx.poll();
  assert.deepStrictEqual([gx.meta.model, gx.meta.effort], ['gpt-6-astra', 'high']);
  const tr = new Transcript(f, 'codex');
  tr.poll();
  assert.deepStrictEqual([tr.meta.model, tr.meta.effort], ['gpt-6.3-astra', 'high']);
  assert.deepStrictEqual(tr.items.filter((i) => i.role === 'event').map((i) => i.text), ['Model changed to gpt-6.3-astra medium', 'Model changed to gpt-6.3-astra high']);
});

test('codex: context % uses the latest request, not the cumulative total, minus codex baseline', () => {
  const f = tmp([
    { type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: { total_tokens: 85631 }, last_token_usage: { input_tokens: 26290, output_tokens: 16, total_tokens: 26306 }, model_context_window: 258400 } } },
  ]);
  const tr = new Transcript(f, 'codex');
  tr.poll();
  const m = chatMeta(tr.meta, 'codex');
  // codex's footer read "Context 6% used" for this exact token_count.
  assert.strictEqual(Math.round(m.pct), 6);
  assert.strictEqual(codexContextPct(12000, 258400), 0);
});

test('codex: injected context is stripped from user bubbles; exec shows the shell command', () => {
  const f = tmp([
    { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '# AGENTS.md instructions for /w\n<INSTRUCTIONS>x</INSTRUCTIONS>' }, { type: 'input_text', text: '<environment_context>\n<cwd>/w</cwd>\n</environment_context>' }] } },
    { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '<environment_context><cwd>/w</cwd></environment_context>\nship it' }] } },
    { type: 'response_item', payload: { type: 'custom_tool_call', name: 'exec', call_id: 'c1', input: "text(await tools.exec_command({cmd:'git status --short',max_output_tokens:1000}));" } },
  ]);
  const tr = new Transcript(f, 'codex');
  tr.poll();
  assert.deepStrictEqual(tr.items.map((i) => [i.role, i.text || i.summary]).slice(1), [['user', 'ship it'], ['tool', 'git status --short']]);
  assert.strictEqual(tr.items[0].role, 'meta');
});

test('claude: /model and /effort confirmations update the chip before the next reply', () => {
  const f = tmp([
    { type: 'assistant', uuid: 'a1', message: { model: 'claude-fable-5-2', usage: { input_tokens: 300000 }, content: [] } },
    { type: 'user', uuid: 'u1', message: { content: '<local-command-stdout>Set model to `Opus 5.5` and saved as your default for new sessions</local-command-stdout>' } },
    { type: 'user', uuid: 'u2', message: { content: '<local-command-stdout>Set effort level to low (saved as your default for new sessions): Quick</local-command-stdout>' } },
  ]);
  const tr = new Transcript(f, 'claude-code');
  tr.poll();
  const m = chatMeta(tr.meta, 'claude-code', ['claude', '--effort', 'high']);
  assert.deepStrictEqual([m.model, m.effort, m.window], ['Opus 5.5', 'Low', 1000000]);
  assert.deepStrictEqual(tr.items.filter((i) => i.role === 'event').map((i) => i.text), ['Model changed to Opus 5.5', 'Effort set to low']);
});

test('codex picker rows: number, label without (current), selection marker', () => {
  const { pickerRows } = require('../lib/models');
  const rows = pickerRows('  Select Model and Effort\n\n› 1. GPT-6.3-Astra (current)  Our most capable\n  2. GPT-6.1 Terra            Efficient\n');
  assert.deepStrictEqual(rows, [{ n: 1, label: 'GPT-6.3-Astra', sel: true }, { n: 2, label: 'GPT-6.1 Terra', sel: false }]);
});

test('attachments: hc put paths are lifted out of the text, for claude (with its image companion) and codex', () => {
  const P = '/home/u/.local/state/herdr-core/default/files/t4w/mj1-cat.png';
  const f = tmp([
    { type: 'user', uuid: 'u1', message: { content: [{ type: 'text', text: '[Image #1]What is this?' }, { type: 'image', source: { type: 'base64', data: 'x' } }] } },
    { type: 'user', uuid: 'm1', isMeta: true, message: { content: [{ type: 'text', text: `[Image: source: ${P}]` }] } },
    { type: 'user', uuid: 'u2', message: { content: `read this\n\n${P.replace('cat.png', 'notes.pdf')}` } },
  ]);
  const tr = new Transcript(f, 'claude-code');
  tr.poll();
  assert.deepStrictEqual(tr.items.map((i) => [i.text, i.files, i.images]), [['What is this?', [P], 1], ['read this', [P.replace('cat.png', 'notes.pdf')], undefined]]);
  const g = tmp([{ type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: `Describe it\n\n${P}` }] } }]);
  const cx = new Transcript(g, 'codex');
  cx.poll();
  assert.deepStrictEqual([cx.items[0].text, cx.items[0].files], ['Describe it', [P]]);
});

test('claude: a message typed mid-turn (a queued_command attachment) is a user message in its place', () => {
  const f = tmp([
    { type: 'assistant', uuid: 'a1', message: { content: [{ type: 'text', text: 'Running the tests.' }] } },
    { type: 'attachment', uuid: 'q1', timestamp: 't1', attachment: { type: 'queued_command', prompt: 'how do I kill a space?', commandMode: 'prompt', origin: { kind: 'human' } } },
    { type: 'attachment', uuid: 'q2', attachment: { type: 'queued_command', commandMode: 'prompt', prompt: [{ type: 'text', text: '[Image #9] Look at the bug' }, { type: 'image', source: { type: 'base64', data: 'x' } }] } },
    { type: 'attachment', uuid: 'n1', attachment: { type: 'queued_command', commandMode: 'task-notification', prompt: '<task-notification>done</task-notification>' } },
    { type: 'attachment', uuid: 'h1', attachment: { type: 'hook_success' } },
    { type: 'assistant', uuid: 'a2', message: { content: [{ type: 'text', text: 'Like this.' }] } },
  ]);
  const tr = new Transcript(f, 'claude-code');
  tr.poll();
  assert.deepStrictEqual(tr.items.map((i) => [i.role, i.text, i.images]), [
    ['assistant', 'Running the tests.', undefined], ['user', 'how do I kill a space?', undefined], ['user', 'Look at the bug', 1], ['assistant', 'Like this.', undefined],
  ]);
});

test('liftFiles lifts <pane-ref> lines out of the text into refs', () => {
  const { liftFiles } = require('../lib/transcript');
  const f = liftFiles('what is this?\n\n<pane-ref pane="README.md" src="/r/README.md" at="Run it" kind="code block">curl &lt;x&gt; &amp; sh</pane-ref>');
  assert.equal(f.text, 'what is this?');
  assert.deepEqual(f.refs, [{ pane: 'README.md', src: '/r/README.md', at: 'Run it', kind: 'code block', text: 'curl <x> & sh' }]);
  // A thing in a plugin's view: the label the view gave it, and its address.
  assert.deepEqual(liftFiles('<pane-ref pane="PR #7" src="plugin:github/pr?n=7" kind="diff line" label="PR #7 · src/a.js · line 12 (+)" url="https://github.com/o/r/pull/7/files#diff-abR12">const a = 1 &amp;&amp; 2;</pane-ref>').refs,
    [{ pane: 'PR #7', src: 'plugin:github/pr?n=7', kind: 'diff line', label: 'PR #7 · src/a.js · line 12 (+)', url: 'https://github.com/o/r/pull/7/files#diff-abR12', text: 'const a = 1 && 2;' }]);
  assert.deepEqual(liftFiles('plain').refs, []);
});

test('liftFiles drops the wrapper Claude Code puts around a long paste', () => {
  const { liftFiles } = require('../lib/transcript');
  assert.equal(liftFiles('<pasted_content id="181d">\nfirst line\n\nsecond\n</pasted_content id="181d">').text, 'first line\n\nsecond');
  assert.equal(liftFiles('look:\n<pasted_content id="ab">\nbody\n</pasted_content id="ab">\nthanks').text, 'look:\nbody\nthanks');
});

test('agentKind: the status app first, else the program in the foreground', () => {
  const kind = (status, name, argv) => agentKind({ status, foreground: name ? { name, argv: argv || [name] } : null });
  assert.strictEqual(kind({ app: 'antigravity', state: 'idle' }, 'agy'), 'antigravity');
  assert.strictEqual(kind(null, 'agy', ['agy', '--model', 'gemini-4-hydrogen-low']), 'antigravity', 'before its first status report');
  assert.strictEqual(kind(null, 'node', ['node', '/opt/google/bin/agy']), 'antigravity');
  assert.strictEqual(kind(null, 'bash', ['bash', '-c', 'echo agy-like; foggy agyle']), 'bash');
  assert.strictEqual(kind({ app: 'claude' }, 'agy'), 'claude-code', 'what the program reports wins');
  assert.strictEqual(kind(null, 'codex'), 'codex');
  assert.strictEqual(kind(null, null), 'shell');
});

test('windowTitle: an Antigravity terminal shows its conversation, not the program or the waiting flag', () => {
  const agy = (title, status = {}) => windowTitle({ title, status: { app: 'antigravity', ...status } });
  assert.strictEqual(agy('Antigravity CLI · Fix the build'), 'Fix the build');
  assert.strictEqual(agy('⚑ 1 needs you · Antigravity CLI · Fix the build'), 'Fix the build');
  assert.strictEqual(agy('⚑ 3 need you · Antigravity CLI'), '');
  assert.strictEqual(agy(''), '');
  assert.strictEqual(agy('Antigravity CLI · Old', { title: 'New' }), 'New');
  assert.strictEqual(agy('A title · with dots'), 'A title · with dots');
  assert.strictEqual(windowTitle({ title: 'Antigravity CLI · x', foreground: { name: 'bash' } }), 'Antigravity CLI · x');
});

// ---------- Antigravity CLI ----------
const AGY = path.join(__dirname, 'fixtures', 'agy', 'chat.jsonl');
const agyItems = (file = AGY) => { const tr = new Transcript(file, 'antigravity'); tr.poll(); return tr; };

test('agy: what the user typed without the injected blocks, replies, thinking, and the sender of an hc note', () => {
  const tr = agyItems();
  const said = tr.items.filter((i) => ['user', 'assistant', 'thinking'].includes(i.role)).map((i) => [i.role, i.text]);
  assert.deepStrictEqual(said.slice(0, 5), [
    ['user', 'Which model are you?'],
    ['thinking', 'The user asks which model answers. The settings change names it.'],
    ['assistant', 'I am **Gemini Helium**, at high effort.'],
    ['user', 'Reply with the single word pong.'],
    ['assistant', 'pong'],
  ]);
  assert.strictEqual(tr.items.find((i) => i.text === 'Reply with the single word pong.').from, 't4b lead');
  assert.ok(!tr.items.some((i) => /ADDITIONAL_METADATA|USER_SETTINGS_CHANGE|USER_REQUEST/.test(i.text || '')));
  assert.strictEqual(tr.items[0].ts, '2026-11-03T12:00:00Z');
  assert.strictEqual(new Set(tr.items.map((i) => i.id)).size, tr.items.length, 'every item has its own id');
});

test('agy: each tool call takes the step that follows it, in order; a canceled or refused one is an error', () => {
  const tools = agyItems().items.filter((i) => i.role === 'tool').map((i) => [i.name, i.summary, i.output, i.error]);
  assert.deepStrictEqual(tools, [
    ['Bash', 'npm test --silent', 'Step was canceled', true],
    ['Question', 'Which colour for the button?', 'A1: Blue', false],
    ['Bash', 'node --version', 'v24.1.0', false],
    ['Bash', 'npm --version', '11.3.0\nnpm error missing: left-pad\n(exit 1)', false],
    ['Read', '/home/dev/repos/devbot/notes.txt', 'Showing lines 1-1 of 1\nship the export on Friday', false],
    ['Bash', 'rm -rf build', 'permission check failed for unsandboxed "rm -rf build": user denied permission to run command:\nrm -rf build\nDo not attempt to circumvent this denial by rephrasing the command, using alternative tools/scripts (e.g. python, sh, curl), or accessing the same target resource. Proceed without performing this action.', true],
  ]);
  const tr = agyItems();
  const both = tr.items.filter((i) => /version/.test(i.summary || ''));
  assert.deepStrictEqual(both.map((i) => i.id), ['s13:c0', 's13:c1'], 'two calls of one reply');
  assert.match(tr.items.find((i) => i.id === 's13:c1').input, /npm ls --depth=0/, 'the whole call is kept for the fold');
});

test('agy: an API error is a notice; the model, effort and tokens follow the last reply, a change is a notice', () => {
  const tr = agyItems();
  const events = tr.items.filter((i) => i.role === 'event').map((i) => [i.kind, i.text]);
  assert.strictEqual(events.length, 2);
  assert.deepStrictEqual(events[0], ['info', 'Model changed to Gemini Hydrogen · low']);
  assert.strictEqual(events[1][0], 'error');
  assert.match(events[1][1], /^API error \(attempt 1\): transport error \(Unavailable, HTTP 503\)/);
  assert.deepStrictEqual([tr.meta.model, tr.meta.effort, tr.meta.tokens], ['gemini-4-hydrogen', 'low', 2203 + 14010 + 78]);
  assert.deepStrictEqual(chatMeta(tr.meta, 'antigravity', ['agy']), { model: 'Gemini Hydrogen', kind: 'antigravity', effort: 'Low', tokens: 16291, window: 512000, pct: 3.2, title: null });
});

test('agy: the chip before the first reply comes from --model, else the saved default; an unknown model has no ring', () => {
  const none = { model: null, effort: null, tokens: 0, window: null, title: null };
  const chip = (argv, settings) => { const m = chatMeta(none, 'antigravity', argv, settings); return [m.model, m.effort, m.pct]; };
  assert.deepStrictEqual(chip(['agy', '--model', 'gemini-4-hydrogen-medium'], { model: 'Gemini Helium (High)' }), ['Gemini Hydrogen', 'Medium', null]);
  assert.deepStrictEqual(chip(['agy', '--model=gemini-helium-xhigh']), ['Gemini Helium', 'Xhigh', null]);
  assert.deepStrictEqual(chip(['agy'], { model: 'Gemini Helium (High)' }), ['Gemini Helium', 'High', null]);
  assert.deepStrictEqual(chip(['agy'], { model: 7 }), [null, null, null]);
  assert.deepStrictEqual(chip(['agy'], {}), [null, null, null]);
  const odd = chatMeta({ ...none, model: 'some-new-model', effort: 'max', tokens: 5000 }, 'antigravity', ['agy']);
  assert.deepStrictEqual([odd.model, odd.effort, odd.window, odd.pct], ['some-new-model', 'Max', null, null]);
  const { agyModel } = require('../lib/transcript');
  assert.deepStrictEqual(agyModel('gemini-4-hydrogen-xhigh'), { model: 'gemini-4-hydrogen', effort: 'xhigh' });
  assert.deepStrictEqual(agyModel('Claude Opus 5.5 (Medium)'), { model: 'Claude Opus 5.5', effort: 'medium' });
  assert.deepStrictEqual(agyModel('gemini-helium'), { model: 'gemini-helium', effort: null });
});

test('agy: user text that holds the wrapper\'s own tags, and input with no wrapper at all', () => {
  const { stripAgyInjected } = require('../lib/transcript');
  assert.strictEqual(stripAgyInjected('<USER_REQUEST>\nwhat does </USER_REQUEST> mean?\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nx\n</ADDITIONAL_METADATA>'), 'what does </USER_REQUEST> mean?');
  assert.strictEqual(stripAgyInjected('plain words\n<ADDITIONAL_METADATA>\nThe current local time is: now.\n</ADDITIONAL_METADATA>'), 'plain words');
  assert.strictEqual(stripAgyInjected('<ADDITIONAL_METADATA>\nonly this\n</ADDITIONAL_METADATA>'), '');
  assert.strictEqual(stripAgyInjected(null), '');
});

test('agy: an odd file gives fewer items, never a throw; a line shows when it is whole; a rewritten file is read again', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aimeros-'));
  const f = path.join(dir, 't.jsonl');
  const odd = [
    'null', '7', '"text"', '[1,2]', '{not json', '{}',
    JSON.stringify({ type: 'USER_INPUT' }),
    JSON.stringify({ type: 'USER_INPUT', content: { nested: true } }),
    JSON.stringify({ step_index: 'x', type: 'PLANNER_RESPONSE', model: 5, content: 9, thinking: [], tool_calls: 'none', input_tokens: 'many' }),
    JSON.stringify({ step_index: 3, type: 'PLANNER_RESPONSE', tool_calls: [null, 4, { name: 'run_command', args: 'ls' }, { args: { CommandLine: ['a'] } }] }),
    JSON.stringify({ step_index: 4, source: 'MODEL', type: 'GENERIC', status: 'DONE', content: null }),
    JSON.stringify({ step_index: 5, source: 'SYSTEM', type: 'SOMETHING_NEW', content: 'not a result' }),
    JSON.stringify({ step_index: 6, source: 'MODEL', type: 'SOMETHING_NEW', status: 'DONE', content: 'Created At: now\nCompleted At: now\nfine' }),
    JSON.stringify({ step_index: 7, source: 'MODEL', type: 'GENERIC', content: 'a step no call waits for' }),
    JSON.stringify({ step_index: 8, source: 'SYSTEM', type: 'ERROR_MESSAGE' }),
    JSON.stringify({ step_index: 9, source: 'USER_EXPLICIT', type: 'USER_INPUT', content: '<USER_REQUEST>\nstill here\n</USER_REQUEST>' }),
  ];
  fs.writeFileSync(f, odd.join('\n') + '\n');
  const tr = new Transcript(f, 'antigravity');
  assert.doesNotThrow(() => tr.poll());
  assert.deepStrictEqual(tr.items.map((i) => [i.role, i.name || i.text, i.output]), [
    ['tool', 'Bash', ''], ['tool', 'tool', 'fine'], ['user', 'still here', undefined],
  ]);
  assert.deepStrictEqual([tr.meta.model, tr.meta.tokens], [null, 0]);
  fs.appendFileSync(f, '{"step_index":10,"source":"MODEL","type":"PLANNER_RESPONSE","content":"ha');
  assert.deepStrictEqual(tr.poll(), []);
  fs.appendFileSync(f, 'lf"}\n');
  assert.strictEqual(tr.poll()[0].text, 'half');
  // agy rolls a long log over: a shorter file is read from its start, with nothing left waiting from before.
  fs.writeFileSync(f, JSON.stringify({ step_index: 0, source: 'MODEL', type: 'GENERIC', content: 'orphan' }) + '\n' + JSON.stringify({ step_index: 1, source: 'USER_EXPLICIT', type: 'USER_INPUT', content: 'new' }) + '\n');
  tr.poll();
  assert.deepStrictEqual(tr.items.map((i) => i.text), ['new']);
  // A file that is gone gives nothing more.
  fs.rmSync(f);
  assert.deepStrictEqual(tr.poll(), []);
});
