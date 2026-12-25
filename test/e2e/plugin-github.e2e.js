// The GitHub plugin's views in a real browser (plugins/github/views): a pull request's overview, files, diff,
// threads, review, checks; an issue; the list; on a desk and on a phone. GitHub is a stand-in for gh
// (test/fixtures/github/fake-gh.js) telling a made-up story, kestrel-labs/courier#482; what the views post is
// kept by the stand-in and read back, so nothing here reaches the network.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

const FIX = path.join(__dirname, '..', 'fixtures', 'github');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'am-ghv-'));
const STATE = path.join(tmp, 'state.json'), MODE = path.join(tmp, 'mode'), LOG = path.join(tmp, 'calls.log');
Object.assign(process.env, { AIMEROS_GH: path.join(FIX, 'fake-gh.js'), FAKE_GH_STORY: 'courier', FAKE_GH_STATE: STATE, FAKE_GH_OUT: MODE, FAKE_GH_LOG: LOG }); // read by the server the harness starts
const { open, PHONE } = require('./harness');

const BIN = path.join(__dirname, '..', '..', 'bin', 'aimeros');
const G = '/api/plugins/github', Q = 'repo=kestrel-labs/courier&n=482';
let t, page, S, A;
const cli = (...args) => new Promise((ok, no) => {
  execFile(process.execPath, [BIN, ...args], { env: { ...t.env, HC_TERMINAL_ID: A }, cwd: t.folder }, (err, stdout, stderr) => (err ? no(new Error(stderr || err.message)) : ok(stdout.trim())));
});
const until = async (f, what, ms = 8000) => {
  for (const end = Date.now() + ms; Date.now() < end;) { try { if (await f()) return; } catch {} await new Promise((r) => setTimeout(r, 60)); }
  assert.fail(`never: ${what}`);
};
const frame = (p = page) => p.frameLocator('#view .pane.on.plugin iframe');
const text = (sel, p = page) => frame(p).locator(sel).first().innerText();
const count = (sel, p = page) => frame(p).locator(sel).count();
// The searches GitHub was asked: the words after the list's own, and the cursor.
const searches = () => { try { return fs.readFileSync(LOG, 'utf8').trim().split('\n').map((l) => JSON.parse(l).args).filter((x) => x.some((y) => y.startsWith('q='))).map((x) => [x.find((y) => y.startsWith('q=')).slice(2), (x.find((y) => y.startsWith('after=')) || '').slice(6)]); } catch { return []; } };
const posted = () => { try { return JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch { return {}; } };
const local = () => t.get(`${G}/pr/local?${Q}`);
const toast = (re, p = page) => until(async () => re.test(await text('.toast', p)), `the toast says ${re}`);
// The first click in a pane a phone has just shown: headless Chrome may not have learnt yet where that frame is,
// and the click goes nowhere. It is made until it took; every one here is a tab or a segment, the same twice.
const first = (loc, took, what) => until(async () => { await loc.click(); await new Promise((r) => setTimeout(r, 80)); return took(); }, what, 15000);
const toFiles = (p) => first(frame(p).locator('.tab[data-t=files]'), async () => (await count('.tab.on[data-t=files]', p)) === 1, 'the Files tab is the one shown');
const clean = () => assert.deepStrictEqual(t.errors.filter((e) => !/sandbox|Blocked a frame|Failed to load resource|net::ERR/i.test(e)), [], 'the console stayed clean');

test.before(async () => {
  t = await open({ spaces: [{ name: '📦 Courier', tabs: 1 }] });
  page = t.page; S = t.spaces[0].id; A = t.spaces[0].tabs[0].terminal;
  await t.api('/api/plugin/enable', { id: 'github', on: true });
  await page.evaluate((x) => AM.select(x), { conv: A, mode: 'chat' });
});
test.after(async () => { if (t) await t.stop(); fs.rmSync(tmp, { recursive: true, force: true }); });

test('a pull request: the header counts what was written by hand; checks and reviews at a glance', async () => {
  await cli('gh', 'pr', 'kestrel-labs/courier#482');
  await frame().locator('.ph h1').waitFor();
  assert.match(await text('.ph h1'), /^Retry with jittered backoff, and stop retrying poison jobs\s*#482$/);
  const head = await text('.ph');
  assert.match(head, /Open/);
  assert.match(head, /maya-okafor/);
  assert.match(head, /retry-jitter[\s\S]*main/);
  await until(async () => /\+172\s*−25/.test(await text('.ph')), 'the diff is in: +172 −25 by hand');
  assert.match(await text('.ph'), /in 9 files, plus 3 generated or large/, 'the lock file, the generated schema and the 1,840-line fixture stand apart');
  assert.match(await text('.ph'), /1 failing[\s\S]*1 running[\s\S]*10 passed/);
  assert.match(await text('.ph'), /1 approved · 1 requested changes[\s\S]*Your review is requested/);
  assert.match(await text('.tab[data-t=files]'), /Files\s*12/);
  assert.strictEqual(await count('.ph [data-a=ext]'), 1, 'Open on GitHub');
  await until(() => page.evaluate(() => AM.space().panes.some((p) => p.title === 'PR #482')), 'the pane is named after the pull request');
  assert.strictEqual(await count('select, .themes, [data-a*=theme], [data-a=mode]'), 0, 'no theme picker of its own');
});

test('the conversation: commits, a bot folded to a line, a review with its threads, and a comment that is posted', async () => {
  const conv = await text('.scr');
  assert.match(conv, /tomas-lind[\s\S]*requested changes/i);
  assert.match(conv, /bundle-bot/);
  const bot = frame().locator('[data-a=bot]').first();
  const before = (await text('.scr')).length;
  await bot.click();
  await until(async () => (await text('.scr')).length > before, 'the bot\'s comment unfolds');
  // A thread named under a review jumps to its line in the diff.
  await frame().locator('[data-a=jump-thread][data-t="T_exhausted"]').first().click();
  await frame().locator('.th.focus[data-thread="T_exhausted"]').waitFor();
  assert.strictEqual(await frame().locator('.tab.on').getAttribute('data-t'), 'files');
  await frame().locator('.tab[data-t=conv]').click();
  await frame().locator('textarea[data-a=cdraft]').fill('Looks close. One question on the cap.');
  await frame().locator('[data-a=post-comment]').click();
  await until(() => (posted().said || []).some((c) => c.n === 482 && c.body === 'Looks close. One question on the cap.'), 'the comment reached GitHub');
  await until(async () => /You[\s\S]*Looks close\. One question on the cap\./.test(await text('.scr')), 'and shows in the conversation');
  assert.strictEqual(await frame().locator('textarea[data-a=cdraft]').inputValue(), '');
});

test('files: the tree with what was written by hand first, a filter, and a file opened', async () => {
  await frame().locator('.tab[data-t=files]').click();
  await frame().locator('.fr').first().waitFor();
  assert.strictEqual(await count('.fr'), 12);
  const rows = await frame().locator('.fr').evaluateAll((l) => l.map((x) => x.innerText.replace(/\s+/g, ' ').trim()));
  assert.match(rows[0], /retry\.ts/);
  assert.match(rows.slice(-3).join(' | '), /replay-2031-03\.json[\s\S]*pnpm-lock\.yaml[\s\S]*config\.schema\.json|pnpm-lock\.yaml|config\.schema\.json/);
  await frame().locator('[data-a=ffilter][data-v=cm]').click();
  assert.strictEqual(await count('.fr'), 2, 'two files have comments');
  await frame().locator('[data-a=ffilter][data-v=all]').click();
  await frame().locator('[data-a=fview][data-v=flat]').click();
  assert.strictEqual(await count('.fr'), 12);
  await frame().locator('[data-a=fview][data-v=tree]').click();
  await frame().locator('.fr[data-f="0"]').click();
  await frame().locator('.df[data-file="0"] .ln').first().waitFor();
});

test('the diff: unified and split, folded lines that open, a lock file and a large one that wait to be asked', async () => {
  const card = '.df[data-file="0"]';
  assert.ok(await count(`${card} .ln.add`) >= 30 && await count(`${card} .ln.del`) >= 9);
  assert.ok(await count(`${card} .ln .cd [class^="y-"]`) > 20, 'coloured as code');
  // Two columns need the room: not in a pane this narrow, where Split says so; in the whole window, yes.
  const split = frame().locator('[data-a=dview][data-v=split]');
  assert.ok(await split.isDisabled(), 'the pane beside the chat is too narrow for two columns');
  await page.click('#lay-maxr');
  await until(async () => !(await split.isDisabled()), 'the pane is the whole window: Split can be picked');
  await split.click();
  await frame().locator(`${card} .ln2`).first().waitFor();
  assert.strictEqual(await count(`${card} .ln`), 0);
  // The pane narrowed while split: unified on its own, and two columns again when the room is back.
  await page.click('#lay-maxr');
  await frame().locator(`${card} .ln`).first().waitFor();
  assert.strictEqual(await count(`${card} .ln2`), 0);
  await page.click('#lay-maxr');
  await frame().locator(`${card} .ln2`).first().waitFor();
  await page.locator('#view .pane.on.plugin iframe').focus();
  await frame().locator('body').press('u');
  await frame().locator(`${card} .ln`).first().waitFor();
  await frame().locator('body').press('s');
  await frame().locator(`${card} .ln2`).first().waitFor();
  await frame().locator('body').press('u');
  await frame().locator(`${card} .ln`).first().waitFor();
  await page.click('#lay-maxr');
  await until(() => split.isDisabled(), 'the pane is beside the chat again');

  const lines = await count(`${card} .ln`);
  const gap = frame().locator(`${card} [data-a=expand]`).first();
  assert.match(await gap.innerText(), /Expand 10 unchanged lines[\s\S]*class RetryScheduler/);
  await gap.click();
  await until(async () => (await count(`${card} .ln`)) === lines + 10, 'the ten lines between the hunks are there');
  assert.strictEqual(await count(`${card} .ln.ex`), 10);

  const lock = '.df[data-file="10"]', big = '.df[data-file="9"]';
  for (const [sel, name] of [[lock, 'pnpm-lock.yaml'], [big, 'replay-2031-03.json']]) assert.match(await text(`${sel} .dfh`), new RegExp(name.replace(/\./g, '\\.')));
  assert.match(await text(`${lock} .hold`), /Lock file/);
  await frame().locator(`${lock} [data-a=load]`).click();
  await frame().locator(`${lock} .ln`).first().waitFor();
  assert.match(await text(`${big} .hold`), /Large diff[\s\S]*1,840 changed lines/);
  await frame().locator(`${big} [data-a=load]`).click();
  await frame().locator(`${big} .ln`).first().waitFor();
  assert.match(await text(`${big} [data-a=more]`), /Showing 200 of 1,84\d lines · Load 200 more/);
  await frame().locator(`${big} [data-a=more]`).click();
  await until(async () => /Showing 400 of/.test(await text(`${big} [data-a=more]`)), 'the next page of the large file');
});

test('viewed: a file is marked, folds, counts, and is remembered; j, k and v from the keyboard', async () => {
  await frame().locator('.df[data-file="0"] [data-a=viewed]').first().click();
  await frame().locator('.df.shut[data-file="0"]').waitFor();
  assert.match(await text('.dbar'), /1\s*of 12 viewed/);
  await until(async () => Object.keys((await local()).viewed).includes('src/queue/retry.ts'), 'the mark is kept on this machine');
  const cur = async () => Number(await frame().locator('.df.cur').getAttribute('data-file'));
  const at = await cur();
  await frame().locator('body').press('j');
  await until(async () => (await cur()) === at + 1, 'j moves to the next file');
  await frame().locator('body').press('j');
  await until(async () => (await cur()) === at + 2, 'and on');
  await frame().locator('body').press('k');
  await until(async () => (await cur()) === at + 1, 'k moves back');
  const f = at + 1;
  await frame().locator('body').press('v');
  await frame().locator(`.df.shut[data-file="${f}"]`).waitFor();
  await frame().locator('body').press('v');
  await frame().locator(`.df[data-file="${f}"]:not(.shut)`).waitFor();
  await frame().locator('.df[data-file="0"] [data-a=viewed]').first().click();
  await frame().locator('.df[data-file="0"]:not(.shut)').waitFor();
  await until(async () => Object.keys((await local()).viewed).length === 0, 'unmarked again');
});

test('comments: a line, a dragged range, a reply; pending until the review, or posted now', async () => {
  const card = '.df[data-file="1"]'; // src/queue/backoff.ts, a new file
  await frame().locator(`${card} .ln[data-n="12"]`).hover();
  await frame().locator(`${card} .ln[data-n="12"] .addc`).click();
  assert.match(await text(`${card} .comp .cl`), /Comment on\s+line 12/);
  await frame().locator(`${card} .comp textarea`).fill('Cap this at `maxDelayMs`?');
  await frame().locator(`${card} [data-a=comp-add]`).click();
  await frame().locator(`${card} .th.pending`).waitFor();
  assert.match(await text(`${card} .th.pending`), /Pending[\s\S]*Cap this at maxDelayMs\?/);
  assert.match(await text('[data-a=review]'), /review\s*1/i);
  await until(async () => (await local()).drafts.length === 1, 'the draft is kept on this machine');
  assert.deepStrictEqual((({ path: p, line, side, body }) => ({ p, line, side, body }))((await local()).drafts[0]), { p: 'src/queue/backoff.ts', line: 12, side: 'RIGHT', body: 'Cap this at `maxDelayMs`?' });

  // Drag down the line numbers for a range.
  const a = await frame().locator(`${card} .ln[data-n="20"] .no`).last().boundingBox(), b = await frame().locator(`${card} .ln[data-n="22"] .no`).last().boundingBox();
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2); await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 4 }); await page.mouse.up();
  await until(async () => /Comment on\s+lines 20–22/.test(await text(`${card} .comp .cl`)), 'the composer is on lines 20–22');
  await frame().locator(`${card} .comp textarea`).fill('This reads well.');
  await frame().locator(`${card} [data-a=comp-now]`).click();
  await until(() => (posted().comments || []).some((c) => c.path === 'src/queue/backoff.ts' && c.line === 22 && c.start_line === 20 && c.body === 'This reads well.'), 'the comment reached GitHub with its range');
  await until(async () => (await count(`${card} .th.open:not(.pending)`)) === 1, 'and is a thread of its own');
  assert.strictEqual((await local()).drafts.length, 1, 'the pending one still waits');

  // A reply in a thread somebody else started, kept for the review.
  const th = '.th[data-thread="T_exhausted"]';
  await frame().locator(`${th} [data-a=reply]`).click();
  await frame().locator(`${th} textarea`).fill('Agree with naming it.');
  await frame().locator(`${th} [data-a=reply-add]`).click();
  await until(async () => /Pending[\s\S]*Agree with naming it\./.test(await text(th)), 'the reply waits in the thread');
  assert.match(await text('[data-a=review]'), /review\s*2/i);
});

test('a thread: resolved and opened again, and handed to the chat', async () => {
  const th = '.th[data-thread="T_exhausted"]';
  assert.match(await text(th), /Lines? 32[\s\S]*3 comments|comments/);
  assert.ok(await count(`${th} .js-suggested-changes-blob`), 'the suggested change is drawn');
  await frame().locator(`${th} [data-a=send-thread]`).click();
  await until(async () => /Review thread on kestrel-labs\/courier#482, src\/queue\/retry\.ts, line 32/.test(await page.locator('#input').inputValue()), 'the thread is in the chat\'s box, not sent');
  assert.match(await page.locator('#input').inputValue(), /tomas-lind: Off by one\?[\s\S]*maya-okafor: [\s\S]*https:\/\/github\.com\/kestrel-labs\/courier\/pull\/482\S*$/);
  await page.locator('#input').fill('');
  await frame().locator(`${th} [data-a=resolve]`).click();
  await frame().locator(`${th}.resolved`).waitFor();
  assert.strictEqual(posted().resolved.T_exhausted, true);
  await frame().locator(`${th} .thh`).click();
  await frame().locator(`${th} [data-a=resolve]`).click();
  await frame().locator(`${th}.open`).waitFor();
  assert.strictEqual(posted().resolved.T_exhausted, false);
});

test('the review: it asks before it is sent, then goes out with its comments and replies', async () => {
  await frame().locator('body').press('r');
  await frame().locator('.sheet').waitFor();
  assert.match(await text('.sheet'), /Finish your review[\s\S]*Pending comments · 2/i);
  await frame().locator('[data-a=rv-kind][data-v=changes]').click();
  await frame().locator('[data-a=rv-next]').click();
  await toast(/what (should|has to) change/i);
  assert.strictEqual(await count('[data-a=rv-submit]'), 0, 'request changes needs words');
  await frame().locator('[data-a=rv-kind][data-v=approve]').click();
  await frame().locator('textarea[data-a=rv-body]').fill('Ship it once the cap is in.');
  await frame().locator('[data-a=rv-next]').click();
  assert.match(await text('.sheet'), /Confirm your review[\s\S]*Approve: courier #482[\s\S]*Posts as octo-tester[\s\S]*2 inline comments go out with it[\s\S]*cannot be unsent[\s\S]*Ship it once the cap is in\./);
  assert.ok(!(posted().reviews || []).length, 'nothing was sent before the yes');
  await frame().locator('[data-a=rv-submit]').click();
  await until(() => (posted().reviews || []).length === 1, 'the review reached GitHub');
  const r = posted().reviews[0];
  assert.deepStrictEqual([r.event, r.body, r.comments.map((c) => [c.path, c.line, c.body])], ['APPROVE', 'Ship it once the cap is in.', [['src/queue/backoff.ts', 12, 'Cap this at `maxDelayMs`?']]]);
  assert.ok(posted().replies.some((x) => x.to === 9101 && x.body === 'Agree with naming it.'), 'the reply went after it');
  await frame().locator('.sheet').waitFor({ state: 'detached' });
  await until(async () => (await local()).drafts.length === 0, 'nothing waits any more');
  await until(async () => (await count('.th.pending')) === 0 && !/review\s*\d/i.test(await text('[data-a=review]')), 'no pending comment is left on screen');
  await until(async () => /2 approved/.test(await text('.ph')), 'the header counts the approval');
});

test('checks: the failing one is open on the step that broke; its log names files of this pull request', async () => {
  await frame().locator('.tab[data-t=checks]').click();
  await frame().locator('.ckd pre.log').waitFor();
  const all = await text('.scr');
  assert.match(all, /1 failing, 1 running, 10 passed/);
  assert.match(all, /CI \/ unit[\s\S]*sqlite store[\s\S]*Step 4 of 6 failed:[\s\S]*pnpm test --store sqlite[\s\S]*exit code 1/);
  assert.match(await text('.ckd pre.log'), /SqliteError: table dead_jobs has no column named reason/);
  await frame().locator('[data-a=ck-chat]').first().click();
  await until(async () => /The check "CI \/ unit \(sqlite store\)" is failing on kestrel-labs\/courier#482/.test(await page.locator('#input').inputValue()), 'the failure is in the chat\'s box');
  assert.match(await page.locator('#input').inputValue(), /Step 4 of 6 failed: pnpm test --store sqlite \(exit code 1\)[\s\S]*SqliteError/);
  await page.locator('#input').fill('');
  await frame().locator('.ckd pre.log [data-a=jump-line]').first().click();
  await frame().locator('.tab.on[data-t=files]').waitFor();
  await until(() => frame().locator('.df[data-file="3"] .ln[data-n="15"]').first().isVisible(), 'dead-letter.ts, line 15');
});

test('an issue and the list: the pull request that closes it, a comment, and the rows that open', async () => {
  await cli('gh', 'issue', 'kestrel-labs/courier#467');
  await until(async () => /#467/.test(await text('.ph h1')), 'the issue is shown');
  assert.match(await text('.card.linked'), /Retry with jittered backoff[\s\S]*#482/);
  assert.strictEqual(await count('.ph [data-a=ext]'), 1);
  await frame().locator('textarea[data-a=cdraft]').fill('Fixed by the retry work.');
  await frame().locator('[data-a=post-comment]').click();
  await until(() => (posted().said || []).some((c) => c.n === 467 && c.body === 'Fixed by the retry work.'), 'the comment reached GitHub');
  await until(async () => /Fixed by the retry work\./.test(await text('.scr')), 'and shows');

  await cli('gh', 'prs', 'kestrel-labs/courier');
  await frame().locator('[data-a=lseg]').first().waitFor();
  assert.match(await text('body'), /Pull requests[\s\S]*Review requests[\s\S]*Yours[\s\S]*Open/);
  assert.strictEqual(await count('[data-a=ext]'), 1);
  await frame().locator('[data-a=lseg][data-v=mine]').click();
  assert.ok(await count('[data-a=open-pr]') >= 1);
  await frame().locator('[data-a=lseg][data-v=here]').click();
  await until(async () => (await count('[data-a=open-pr]')) === 5, 'the five open pull requests of the repository');
  await frame().locator('[data-a=open-pr][data-n="482"]').first().click();
  await until(async () => /#482/.test(await text('.ph h1')), 'the row opens the pull request\'s pane');
  assert.strictEqual(await page.evaluate((id) => AM.state.spaces.find((s) => s.id === id).panes.filter((p) => /github\/pr\?/.test(p.url)).length, S), 1, 'the pane that was already there');
});

test('the theme is the app\'s: the space\'s colours and light or dark arrive over the bridge, live', async () => {
  const bg = () => frame().locator('body').evaluate((b) => getComputedStyle(b).backgroundColor);
  const kw = () => frame().locator('body').evaluate((b) => getComputedStyle(b).getPropertyValue('--syn-kw').trim());
  const was = [await bg(), await kw()];
  await t.api('/api/space/theme', { space: S, theme: 'solarized-light' });
  await until(async () => (await bg()) !== was[0], 'the view took the space\'s theme');
  const light = await bg(), [r, g, b] = light.match(/\d+/g).map(Number);
  assert.ok(r + g + b > 600, `a light background: ${light}`);
  assert.notStrictEqual(await kw(), was[1], 'the code colours follow the theme\'s own');
  await t.api('/api/space/theme', { space: S, theme: null });
  await until(async () => (await bg()) === was[0], 'and went back with it');
});

test('gh not logged in: the view says so, with the command, and loads once it is', async () => {
  fs.writeFileSync(MODE, 'logged-out');
  // What is on screen stays, with a word about why it could not be refreshed.
  await t.api('/api/pane/open', { space: S, target: 'plugin:github/pr?n=12&repo=acme/rocket' });
  await until(async () => /gh auth login/.test(await text('.oops')), 'the command to run is on screen');
  assert.match(await text('.oops'), /gh is not logged in on this machine[\s\S]*Nothing is stored in AimerOS[\s\S]*\$\s*gh auth login[\s\S]*Copy[\s\S]*Check again/);
  assert.strictEqual(await count('[data-a=copy][data-text="gh auth login"]'), 1);
  fs.writeFileSync(MODE, '');
  await frame().locator('[data-a=retry]').click();
  await until(async () => /Double the thrust and document the nozzle/.test(await text('.ph h1')), 'Check again loads it');
  clean();
});

test('a phone: the files, a diff a file at a time, a tap to comment, and Mark viewed moves on', async () => {
  const phone = await t.newPage({ viewport: PHONE, hasTouch: true });
  // Clicks, not taps, inside the view: headless Chrome places the click it makes from an emulated tap in a
  // sandboxed frame off by the frame's own offset. The touches themselves (the swipe below) arrive where they should.
  const F = frame(phone), tx = (sel) => text(sel, phone);
  await phone.evaluate(() => AM.phone('panes'));
  await cli('gh', 'pr', 'kestrel-labs/courier#482');
  await F.locator('body.phone .ph h1').waitFor();
  await until(async () => /Retry with jittered backoff/.test(await tx('.ph h1')), 'the pull request is the pane shown');
  await until(async () => /\+172\s*−25/.test(await tx('.ph')), 'the diff is in');
  assert.match(await tx('.ph'), /Retry with jittered backoff[\s\S]*\+172\s*−25/);
  await F.locator('.tab[data-t=files]').click();
  await F.locator('.fr[data-f="0"]').click();
  await F.locator('.pfh').waitFor();
  assert.match(await tx('.pfh'), /src\/queue\/[\s\S]*retry\.ts/);
  assert.match(await tx('.pnav'), /Files\s*1\/12[\s\S]*Viewed[\s\S]*Review/);
  assert.strictEqual(await count('.df', phone), 0, 'one file at a time');
  assert.strictEqual(await count('.pfh [data-a=tolist], .pfh [data-a=review]', phone), 0, 'the header is the path alone: no arrow, no button');
  // A tap on the header shows the whole path, with what to do with it.
  await F.locator('.pfh [data-a=path]').click();
  assert.strictEqual(await tx('.sheet.pathsh .full'), 'src/queue/retry.ts');
  assert.match(await tx('.sheet.pathsh .shf'), /Copy path[\s\S]*Copy name[\s\S]*Open on GitHub/);
  assert.match(await F.locator('.sheet.pathsh [data-a=path-open]').getAttribute('data-url'), /^https:\/\/github\.com\/kestrel-labs\/courier\/pull\/482\/files#diff-[0-9a-f]{64}$/);
  await F.locator('.sheet.pathsh [data-a=sheet-close]').click();
  await F.locator('.sheet').waitFor({ state: 'detached' });

  // Tap a line, then another for a range, and comment from the sheet.
  await F.locator('.ln[data-s="n"][data-n="6"]').click();
  assert.match(await tx('.selbar'), /Line 6[\s\S]*Tap another line/);
  await F.locator('.ln[data-s="n"][data-n="8"]').click();
  assert.match(await tx('.selbar'), /Lines 6–8/);
  await F.locator('[data-a=sel-comment]').click();
  assert.match(await tx('.sheet'), /Comment on lines 6–8/);
  await F.locator('.sheet textarea').fill('From the phone.');
  await F.locator('.sheet [data-a=comp-add]').click();
  await F.locator('.th.pending').waitFor();
  assert.match(await tx('.pnav [data-a=review]'), /Review\s*1/, 'the review is in the bar at the bottom, with what waits for it');

  // Mark viewed: this file is done, the next one that is not viewed takes its place.
  await F.locator('.pnav [data-a=viewed]').click();
  await until(async () => /backoff\.ts/.test(await tx('.pfh')), 'the next unviewed file is shown');
  await toast(/Viewed\. Next: backoff\.ts/, phone);
  assert.match(await tx('.pnav'), /Files\s*2\/12/);
  await F.locator('.pnav [data-a=next]').click();
  await until(async () => /worker\.ts/.test(await tx('.pfh')), 'next');
  await F.locator('.pnav [data-a=prev]').click();
  await until(async () => /backoff\.ts/.test(await tx('.pfh')), 'previous');
  // A swipe to the left is the next file.
  // On the code, not on a thread: a thread's own text is read and selected, never swiped.
  const line = await F.locator('.ln[data-n="3"]').boundingBox();
  const cdp = await phone.context().newCDPSession(phone);
  const touch = (type, x) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y: line.y + line.height / 2 }] });
  await touch('touchStart', 320); for (const x of [260, 180, 100, 60]) await touch('touchMove', x); await touch('touchEnd');
  await until(async () => /worker\.ts/.test(await tx('.pfh')), 'the swipe moved to the next file');
  await phone.waitForTimeout(120); // the click a swipe may end in is ignored for a moment

  await F.locator('.pnav [data-a=sheet-files]').click();
  assert.match(await tx('.sheet'), /Files[\s\S]*retry\.ts/);
  assert.strictEqual(await F.locator('.sheet .fr .vw.on').count(), 1, 'the viewed one is ticked');
  await F.locator('.sheet .fr[data-f="0"]').click();
  await until(async () => /retry\.ts/.test(await tx('.pfh')), 'the sheet opens a file');

  // The review, from the phone, with its pending comment; it asks first.
  await F.locator('.pnav [data-a=review]').click();
  await F.locator('.sheet [data-a=rv-next]').click();
  assert.match(await tx('.sheet'), /Confirm your review[\s\S]*Comment: courier #482[\s\S]*1 inline comment goes out with it/);
  const before = (posted().reviews || []).length;
  await F.locator('.sheet [data-a=rv-submit]').click();
  await until(() => (posted().reviews || []).length === before + 1, 'the review reached GitHub');
  assert.deepStrictEqual(posted().reviews.at(-1).comments.map((c) => [c.path, c.start_line, c.line, c.body]), [['src/queue/retry.ts', 6, 8, 'From the phone.']]);

  // Back to the pull request: from the files, where the header's arrow used to be.
  await F.locator('.sheet').waitFor({ state: 'detached' });
  await F.locator('.pnav [data-a=sheet-files]').click();
  await F.locator('.sheet [data-a=tolist]').click();
  await F.locator('.tab[data-t=checks]').click();
  await F.locator('.ckd pre.log').waitFor();
  assert.strictEqual(await count('.ph [data-a=ext]', phone), 1, 'Open on GitHub, on the phone too');
  await phone.context().close();
  clean();
});

// acme/rocket#31: made-up folders and names too long for a line.
const LONG = 'plugin:github/pr?n=31&repo=acme/rocket';
const DIR = 'web/src/features/workspace/components/BillingSettings/InvoiceTable/', TEST = 'WorkspaceBillingSettingsPage.integration.test.tsx', PY = 'generate_invoice_number_sequence-for-legacy-accounts.py';
// What a row or a header shows: its words, whether they hold in their box, and how tall it is.
const box = (loc) => loc.evaluate((e) => { const r = e.getBoundingClientRect(); return { text: e.innerText, fits: e.scrollWidth <= e.clientWidth, top: r.top, h: r.height, mid: r.top + r.height / 2, right: r.right, cut: getComputedStyle(e).textOverflow }; });

test('long names in the list: the folder wraps after a slash, the name at a dot or a capital, and nothing is cut', async () => {
  const phone = await t.newPage({ viewport: { width: 360, height: 740 }, hasTouch: true }), F = frame(phone);
  await phone.evaluate(() => AM.phone('panes'));
  await t.api('/api/pane/open', { space: S, target: LONG });
  await until(async () => /#31/.test(await text('.ph h1', phone)), 'the pull request with the long names');
  await toFiles(phone);
  await F.locator('.fr[data-f="1"]').waitFor();
  for (const [f, name] of [[0, 'InvoiceTableRowWithInlineActions.tsx'], [1, TEST], [3, PY]]) {
    const fn = await box(F.locator(`.fr[data-f="${f}"] .fn`));
    assert.strictEqual(fn.text, name, 'the whole name, with no mark in it');
    assert.ok(fn.fits && fn.cut !== 'ellipsis' && fn.h >= 40, `${name} is on ${fn.h / 20} lines, inside its row`);
    // Each piece between two places where it may wrap is on one line: a word is never broken.
    const pieces = await F.locator(`.fr[data-f="${f}"] .fn b`).evaluate((b) => [...b.childNodes].filter((n) => n.nodeType === 3).map((n) => { const r = document.createRange(); r.selectNodeContents(n); return [n.data, r.getClientRects().length]; }));
    assert.ok(pieces.length > 2 && pieces.every(([, lines]) => lines === 1), JSON.stringify(pieces));
    // The status, the counts and the box stay with the first line.
    for (const sel of ['.gst', '.pm', '.vw']) assert.ok(Math.abs((await box(F.locator(`.fr[data-f="${f}"] ${sel}`))).mid - (fn.top + 10)) <= 2, `${sel} is level with the first line of ${name}`);
  }
  const one = await box(F.locator('.fr[data-f="2"] .fn'));
  assert.deepStrictEqual([one.text, one.h], ['index.tsx', 20], 'a short name is one line, as before');
  const dir = await box(F.locator('.flh').first());
  assert.strictEqual(dir.text, DIR);
  assert.ok(dir.fits && dir.h > 30, 'the folder is on two lines');
  assert.ok((await F.locator('.flh').first().locator('.ps').evaluateAll((l) => l.map((e) => e.getClientRects().length))).every((n) => n === 1), 'and breaks only after a slash');
  const sizes = await F.locator('.fr[data-f="1"]').evaluate((r) => [getComputedStyle(r.querySelector('.fn')).fontSize, getComputedStyle(document.querySelector('.flh')).fontSize]);
  assert.strictEqual(sizes[0], sizes[1], 'the name is the size of its folder');
  await phone.context().close();
});

test('a long name in the diff\'s header: two lines, the folder cut at its start, the name in its middle, the whole path a tap away', async () => {
  const phone = await t.newPage({ viewport: { width: 360, height: 740 }, hasTouch: true }), F = frame(phone);
  await phone.context().grantPermissions(['clipboard-read']).catch(() => {});
  await phone.evaluate(() => AM.phone('panes'));
  await t.api('/api/pane/open', { space: S, target: LONG });
  await until(async () => /#31/.test(await text('.ph h1', phone)), 'the pull request with the long names');
  await toFiles(phone);
  await F.locator('.fr[data-f="1"]').click();
  await F.locator('.pfh').waitFor();
  const name = () => box(F.locator('.pfh .pnm')), dir = () => box(F.locator('.pfh .pth'));
  await until(async () => /…/.test((await name()).text), 'the name is cut to fit');
  let n = await name(), d = await dir();
  assert.match(n.text, /^Workspace\S*….*\.test\.tsx$/, `the start and both extensions stay: ${n.text}`);
  assert.ok(n.fits && n.text.length > 30, 'as much of it as the line holds');
  assert.match(d.text, /^…\S*BillingSettings\/InvoiceTable\/$/, `the folder keeps its end: ${d.text}`);
  assert.ok(d.fits);
  assert.match(await text('.pfh .r1', phone), /InvoiceTable\/\s*M\s*\+3\s*−0/, 'the status and the counts are on the folder\'s line');
  assert.ok(d.top < n.top && n.right > 340, 'the name has a line of its own, as wide as the pane');
  const tall = (await box(F.locator('.pfh'))).h;
  // The bar at the bottom holds in 360px, the review in it.
  const bar = await F.locator('.pnav').evaluate((e) => ({ fits: e.scrollWidth <= e.clientWidth, right: Math.max(...[...e.children].map((b) => b.getBoundingClientRect().right)), words: [...e.children].map((b) => b.innerText.replace(/\s+/g, ' ').trim()), wraps: [...e.children].some((b) => b.getBoundingClientRect().height > 50) }));
  assert.deepStrictEqual(bar.words, ['', 'Files 2/4', 'Viewed', 'Review', '']);
  assert.ok(bar.fits && bar.right <= 360 && !bar.wraps, JSON.stringify(bar));
  // The header is as tall for a short name as for a long one.
  await F.locator('.pnav [data-a=next]').click();
  await until(async () => (await name()).text === 'index.tsx', 'the next file');
  assert.strictEqual((await box(F.locator('.pfh'))).h, tall);
  await F.locator('.pnav [data-a=next]').click();
  await until(async () => /^generate_\S*…\S*accounts\.py$/.test((await name()).text), 'a name with no capitals is cut the same way');
  assert.strictEqual((await dir()).text, 'tools/release-scripts/', 'a folder that fits is whole');
  assert.strictEqual((await box(F.locator('.pfh'))).h, tall);

  // A tap on the path or on the name: all of it, and what to do with it.
  await F.locator('.pfh .pnm').click();
  await F.locator('.sheet.pathsh').waitFor();
  assert.strictEqual(await text('.sheet.pathsh .full', phone), `tools/release-scripts/${PY}`);
  assert.strictEqual(await text('.sheet.pathsh .full b', phone), PY, 'the name stands out');
  const btns = await F.locator('.sheet.pathsh .shf .btn').evaluateAll((l) => l.map((b) => [b.innerText.trim(), b.scrollWidth <= b.clientWidth, b.getBoundingClientRect().right <= 360]));
  assert.deepStrictEqual(btns, [['Copy path', true, true], ['Copy name', true, true], ['Open on GitHub', true, true]]);
  await F.locator('.sheet.pathsh [data-a=path-copy]').first().click();
  await toast(/Path copied/, phone);
  assert.strictEqual(await count('.sheet', phone), 0, 'the sheet is gone once it is copied');
  const got = await phone.evaluate(() => navigator.clipboard.readText()).catch(() => null);
  if (got != null) assert.strictEqual(got, `tools/release-scripts/${PY}`, 'the path is on the clipboard');
  await F.locator('.pfh .pth').click();
  await F.locator('.sheet.pathsh [data-a=path-copy]').nth(1).click();
  await toast(/Name copied/, phone);

  // The phone turned on its side: the name is measured again, and now it fits.
  await phone.setViewportSize({ width: 740, height: 360 });
  await until(async () => (await name()).text === PY, 'the whole name, on a wider line');
  await phone.setViewportSize({ width: 360, height: 740 });
  await until(async () => /…/.test((await name()).text), 'and cut again when it is narrow');
  await phone.context().close();
  clean();
});

test('a long name on the desk: the folder gives way first, then the name in its middle, and a click shows the path', async () => {
  await t.api('/api/pane/open', { space: S, target: LONG });
  await until(async () => /#31/.test(await text('.ph h1')), 'the pull request with the long names');
  await frame().locator('.tab[data-t=files]').click();
  await frame().locator('.fr[data-f="0"]').click();
  const fn = (f) => frame().locator(`.df[data-file="${f}"] .dfh .fn`), ROW = 'InvoiceTableRowWithInlineActions.tsx';
  await until(async () => /^…/.test(await fn(0).innerText()), 'the folder is cut at its start');
  const whole = await box(fn(0));
  assert.match(whole.text, /^…\S*Table\/InvoiceTableRowWithInlineActions\.tsx$/, `the name is whole and the folder keeps its end: ${whole.text}`);
  assert.ok(whole.fits && whole.cut !== 'ellipsis');
  assert.strictEqual(await fn(0).getAttribute('title'), DIR + ROW, 'the path under the pointer');
  // A name longer than the header: the folder is down to a mark, and the name is cut in its middle.
  const cut = await box(fn(1));
  assert.match(cut.text, /^…\/Workspace\S*…\S*\.test\.tsx$/, `its start and both extensions stay: ${cut.text}`);
  assert.ok(cut.fits);
  assert.strictEqual((await box(fn(2))).text.split('/').pop(), 'index.tsx');
  await fn(0).click();
  await frame().locator('.sheet.pathsh').waitFor();
  assert.strictEqual(await text('.sheet.pathsh .full'), DIR + ROW);
  assert.match(await text('.sheet.pathsh .shf'), /Copy path[\s\S]*Copy name[\s\S]*Open on GitHub/);
  assert.strictEqual(await count('.df.shut[data-file="0"]'), 0, 'a click on the name does not fold the file');
  await page.locator('#view .pane.on.plugin iframe').focus();
  await frame().locator('body').press('Escape');
  await frame().locator('.sheet').waitFor({ state: 'detached' });
  // With the whole window to itself the path is whole.
  await page.click('#lay-maxr');
  await until(async () => (await fn(1).innerText()) === DIR + TEST, 'measured again when the pane is wider');
  await page.click('#lay-maxr');
  await until(async () => /^…\/Workspace/.test(await fn(1).innerText()), 'and when it is narrow again');
});

test('split or unified by the pane\'s width: a phone on its side shows two columns, upright it shows one', async () => {
  const patch = (settings) => fetch(`${t.url}/api/plugin/settings`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: 'github', settings }) });
  await patch({ layout: 'split' });
  const phone = await t.newPage({ viewport: { width: 852, height: 393 }, hasTouch: true }), F = frame(phone);
  await phone.evaluate(() => AM.phone('panes'));
  await t.api('/api/pane/open', { space: S, target: LONG });
  await until(async () => /#31/.test(await text('.ph h1', phone)), 'the pull request');
  await toFiles(phone);
  await F.locator('.fr[data-f="1"]').click();
  await F.locator('body.phone .pfh').waitFor();
  await F.locator('.ln2').first().waitFor();
  assert.strictEqual(await count('.ln', phone), 0, 'two columns in a pane 852px wide');
  assert.strictEqual(await count('.pnav [data-a=review]', phone), 1, 'still a file at a time, with its bar');
  assert.strictEqual((await box(F.locator('.pfh .pnm'))).text, TEST, 'and the name whole');
  // A line is tapped to comment there, as in one column.
  await F.locator('.half[data-s="n"][data-n="16"]').last().click();
  assert.match(await text('.selbar', phone), /Line 16/);
  await F.locator('[data-a=sel-cancel]').click();
  // Upright: one column, while the pane is open.
  await phone.setViewportSize({ width: 390, height: 844 });
  await F.locator('.ln').first().waitFor();
  assert.strictEqual(await count('.ln2', phone), 0, 'one column at 390px, whatever the setting');
  await phone.setViewportSize({ width: 852, height: 393 });
  await F.locator('.ln2').first().waitFor();
  await phone.context().close();
  await patch({ layout: 'unified' });
  // The setting says what it is for.
  const pl = (await t.get('/api/plugins')).plugins.find((p) => p.id === 'github');
  assert.match(JSON.stringify(pl), /Diff layout when the pane is wide[\s\S]*Narrow panes always show unified/);
  clean();
});

// The organization "acme" and its bot are made up (fake-gh.js): 64 pull requests of app/acme-bot in four
// repositories, each with the label of its kind.
test('a search across repositories: opened with --search, each row with its repository and labels, kept by the pane', async () => {
  const BOT = 'org:acme author:app/acme-bot';
  const id = await cli('gh', 'prs', '--search', BOT);
  const field = frame().locator('input[data-a=lq]'), rows = () => count('[data-a=open-pr]'), all = frame().locator('[data-a=lseg][data-v=found]');
  const url = () => page.evaluate((x) => AM.space().panes.find((p) => p.id === x).url, id);
  await until(async () => (await rows()) === 50, 'the first fifty the search finds');
  assert.strictEqual(await url(), 'plugin:github/prs?q=org:acme%20author:app/acme-bot');
  assert.strictEqual(await field.inputValue(), BOT, 'the field says what the list is');
  assert.deepStrictEqual([await count('[data-a=lseg].on'), await all.getAttribute('class')].join(' '), '1 grow on', 'All is the list shown');
  assert.match(await all.innerText(), /All\s*64/);
  assert.match(await text('.lgh'), /Everything that matches · 50 of 64/i);
  assert.match(await text('.lfilter'), /org:acme author:app\/acme-bot[\s\S]*Clear/);
  // One list, four repositories: each row says whose it is, owner and all.
  const subs = await frame().locator('[data-a=open-pr] .sub code').allInnerTexts();
  assert.deepStrictEqual([...new Set(subs.map((x) => x.replace(/#\d+$/, '')))].sort(), ['acme/docs-site', 'acme/launchpad', 'acme/rocket', 'acme/telemetry']);
  assert.strictEqual(subs[0], 'acme/rocket#2000');
  // The labels, in GitHub's colours.
  const labels = (n) => frame().locator(`[data-a=open-pr][data-n="${n}"] .lb`).evaluateAll((l) => l.map((e) => [e.textContent, e.style.getPropertyValue('--c')]));
  assert.deepStrictEqual(await labels(2000), [['bot-flaky-tests', '#d93f0b'], ['automerge', '#fbca04']]);
  assert.deepStrictEqual(await labels(1999), [['bot-deps', '#0e8a16']]);
  assert.strictEqual(await frame().locator('[data-a=open-pr]').evaluateAll((l) => l.filter((b) => !b.querySelector('.lb')).length), 0, 'every row has its labels');
  // They read on a dark theme and on a light one: the text stands out from the row under it.
  const contrast = () => frame().locator('[data-a=open-pr] .lb').evaluateAll((l) => {
    const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    const rgb = (v) => { c.clearRect(0, 0, 1, 1); c.fillStyle = v; c.fillRect(0, 0, 1, 1); return [...c.getImageData(0, 0, 1, 1).data].slice(0, 3); };
    const lum = (v) => { const [r, g, b] = rgb(v).map((x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const under = lum(getComputedStyle(document.querySelector('.card')).backgroundColor);
    return Math.min(...l.map((e) => { const a = lum(getComputedStyle(e).color); return (Math.max(a, under) + 0.05) / (Math.min(a, under) + 0.05); }));
  });
  assert.ok((await contrast()) >= 3, `dark: ${await contrast()}`);
  await t.api('/api/space/theme', { space: S, theme: 'solarized-light' });
  await until(async () => { const [r, g, b] = (await frame().locator('body').evaluate((x) => getComputedStyle(x).backgroundColor)).match(/\d+/g).map(Number); return r + g + b > 600; }, 'the light theme arrived');
  assert.ok((await contrast()) >= 3, `light: ${await contrast()}`);
  await t.api('/api/space/theme', { space: S, theme: null });

  // The next page, by the cursor.
  assert.match(await text('[data-a=lmore]'), /Showing 50 of 64 · Load 14 more/);
  await frame().locator('[data-a=lmore]').click();
  await until(async () => (await rows()) === 64, 'the other fourteen');
  assert.strictEqual(await count('[data-a=lmore]'), 0);
  assert.deepStrictEqual(searches().filter(([q]) => q === `is:pr is:open ${BOT} sort:updated-desc`).map((x) => x[1]), ['', 'c50'], 'the words alone went to GitHub, a page at a time');

  // A click on a label: the search keeps to it, the row does not open, and the pane is that search now.
  await frame().locator('body').evaluate(() => { window.sameFrame = true; });
  await frame().locator('[data-a=open-pr][data-n="1999"] .lb', { hasText: 'bot-deps' }).click();
  await until(async () => (await rows()) === 21, 'only the dependency bumps');
  assert.strictEqual(await field.inputValue(), `${BOT} label:bot-deps`);
  assert.match(await all.innerText(), /All\s*21/);
  await until(async () => (await url()) === 'plugin:github/prs?q=org:acme%20author:app/acme-bot%20label:bot-deps', 'the pane\'s target follows the search');
  assert.strictEqual(await page.evaluate((x) => AM.space().panes.filter((p) => /github\/prs/.test(p.url) && p.id === x).length, id), 1, 'the same pane, and no pull request opened');
  assert.strictEqual(await frame().locator('body').evaluate(() => window.sameFrame === true), true, 'the view was not loaded again for it');
  await frame().locator('[data-a=open-pr][data-n="1999"] .lb', { hasText: 'bot-deps' }).click();
  assert.strictEqual(await field.inputValue(), `${BOT} label:bot-deps`, 'a label that is already searched for is not added twice');

  // The page loaded again: the list is where it was left.
  await page.reload();
  await page.evaluate((x) => AM.select(x), { conv: A, mode: 'chat' });
  await until(async () => (await rows()) === 21, 'the search came back with the page');
  assert.deepStrictEqual([await field.inputValue(), await count('[data-a=lseg][data-v=found].on')], [`${BOT} label:bot-deps`, 1]);

  // Typed in the field: the pane follows that too. Cleared: the plain list again, and no All.
  await field.fill('org:acme label:bug');
  await until(async () => (await rows()) === 6, 'another search, typed');
  assert.match(await frame().locator('[data-a=open-pr] .sub').first().innerText(), /^rocket#300\s*mona-test$/, 'one repository: its name is enough');
  await until(async () => (await url()) === 'plugin:github/prs?q=org:acme%20label:bug', 'and the pane is that one');
  await frame().locator('[data-a=lq-clear]').click();
  await until(async () => (await count('[data-a=lseg][data-v=found]')) === 0 && (await count('[data-a=lseg][data-v=req].on')) === 1, 'no words: review requests and yours');
  await until(async () => (await url()) === 'plugin:github/prs', 'the pane is the plain list');

  // On a phone the labels take the lines they need, and nothing scrolls sideways.
  await field.fill(BOT);
  await until(async () => (await url()) === 'plugin:github/prs?q=org:acme%20author:app/acme-bot', 'back on the bot');
  const phone = await t.newPage({ viewport: PHONE, hasTouch: true }), F = frame(phone);
  await phone.evaluate(() => AM.phone('panes'));
  await F.locator('body.phone input[data-a=lq]').waitFor();
  await until(async () => (await count('[data-a=open-pr]', phone)) === 50, 'fifty on the phone');
  assert.strictEqual(await F.locator('input[data-a=lq]').inputValue(), BOT);
  assert.deepStrictEqual(await F.locator('.scr').evaluate((s) => [s.scrollWidth <= s.clientWidth, [...document.querySelectorAll('.pr .lb')].every((e) => e.getBoundingClientRect().right <= innerWidth)]), [true, true]);
  await phone.context().close();
  clean();
});

// kestrel-labs/depot: a made-up repository with 120 open pull requests, which the stand-in gives a page at a time.
test('the list is a search on GitHub: how many there are in all, the next page, and the words typed in the field', async () => {
  await cli('gh', 'prs', 'kestrel-labs/depot');
  const open = frame().locator('[data-a=lseg][data-v=here]'), rows = () => count('[data-a=open-pr]'), field = frame().locator('input[data-a=lq]');
  await open.click();
  await until(async () => (await rows()) === 50, 'the first fifty of the repository');
  assert.match(await text('.lgh'), /Open in depot · 50 of 120/i, 'the list says how many there are');
  assert.match(await open.innerText(), /Open\s*120/);
  assert.match(await text('[data-a=lmore]'), /Showing 50 of 120 · Load 50 more/);
  await frame().locator('[data-a=lmore]').click();
  await until(async () => (await rows()) === 100, 'the next fifty, under the first');
  assert.match(await text('.lgh'), /100 of 120/i);
  assert.match(await text('[data-a=lmore]'), /Showing 100 of 120 · Load 20 more/);
  await frame().locator('[data-a=lmore]').click();
  await until(async () => (await rows()) === 120, 'and the last twenty');
  assert.strictEqual(await count('[data-a=lmore]'), 0, 'nothing more to load');
  assert.match(await text('.lgh'), /Open in depot · 120$/i);
  const ns = await frame().locator('[data-a=open-pr]').evaluateAll((l) => l.map((b) => Number(b.dataset.n)));
  assert.deepStrictEqual([ns[0], ns.at(-1), new Set(ns).size], [900, 781, 120], 'in order, each once');
  assert.deepStrictEqual(searches().filter(([q]) => /repo:kestrel-labs\/depot$/.test(q) && !/@me/.test(q)).map((x) => x[1]), ['', 'c50', 'c100'], 'each page was asked once, by the cursor of the one before');

  // The field: GitHub's own qualifiers, asked once the typing pauses, and shown as the filter in force.
  await field.click();
  await page.keyboard.type('author:maya-okafor draft:false', { delay: 15 });
  await until(async () => (await rows()) === 26, 'only maya-okafor\'s, drafts left out');
  assert.match(await text('.lfilter'), /author:maya-okafor draft:false[\s\S]*Clear/);
  assert.match(await open.innerText(), /Open\s*26/);
  assert.match(await text('.lgh'), /Open in depot · 26$/i);
  assert.ok((await frame().locator('[data-a=open-pr] .sub').allInnerTexts()).every((x) => /maya-okafor/.test(x)));
  assert.deepStrictEqual([await field.inputValue(), await field.evaluate((e) => e === document.activeElement)], ['author:maya-okafor draft:false', true], 'the field kept its words and the caret');
  assert.strictEqual(searches().filter(([q]) => /repo:kestrel-labs\/depot author:/.test(q) && !/@me/.test(q)).length, 1, 'one search for the whole phrase, not one a letter');
  // More words, and Enter does not wait.
  await page.keyboard.type(' retry');
  await page.keyboard.press('Enter');
  await until(async () => (await rows()) === 8, 'free text is looked for too');
  assert.ok((await frame().locator('[data-a=open-pr] .t').allInnerTexts()).every((x) => /^Retry/.test(x)));
  assert.ok(searches().some(([q]) => q === 'is:pr is:open archived:false sort:updated-desc repo:kestrel-labs/depot author:maya-okafor draft:false retry'), 'the words go to GitHub after the list\'s own');
  await field.fill('nothing-like-this');
  await until(async () => /No open pull request matches/.test(await text('.scr')), 'a search with no answer says so');
  await frame().locator('[data-a=lq-clear]').click();
  await until(async () => (await rows()) === 50, 'cleared: the list as it was');
  assert.deepStrictEqual([await field.inputValue(), await count('.lfilter')], ['', 0]);
  // Yours and the review requests are counted the same way, inside the repository.
  assert.match(await frame().locator('[data-a=lseg][data-v=mine]').innerText(), /Yours\s*30/);
  assert.match(await frame().locator('[data-a=lseg][data-v=req]').innerText(), /Review requests\s*8/);

  // On a phone: the same field, the same button.
  const phone = await t.newPage({ viewport: PHONE, hasTouch: true }), F = frame(phone), n = () => count('[data-a=open-pr]', phone);
  await phone.evaluate(() => AM.phone('panes'));
  await F.locator('body.phone input[data-a=lq]').waitFor();
  await first(F.locator('[data-a=lseg][data-v=here]'), async () => (await count('[data-a=lseg][data-v=here].on', phone)) === 1, 'the repository\'s open ones are the list shown');
  await until(async () => (await n()) === 50, 'fifty on the phone');
  assert.match(await text('.lgh', phone), /50 of 120/i);
  await F.locator('[data-a=lmore]').click();
  await until(async () => (await n()) === 100, 'fifty more');
  await F.locator('input[data-a=lq]').fill('label:bug');
  await until(async () => (await n()) === 12, 'the label, searched on GitHub');
  assert.match(await text('.lfilter', phone), /label:bug/);
  assert.deepStrictEqual(await F.locator('.scr').evaluate((s) => [s.scrollWidth <= s.clientWidth, getComputedStyle(document.querySelector('input[data-a=lq]')).fontSize]), [true, '16px'], 'nothing scrolls sideways, and the field does not zoom the page');
  await phone.context().close();
  clean();
});


// ---------- labels in the header, and merging ----------
// acme/rocket #40 to #48 (fake-gh.js): one made-up pull request in the states a merge meets. Nothing here merges
// anything anywhere: the stand-in keeps what the pane asked for in a file, and answers from it.
const rocket = async (n) => { await cli('gh', 'pr', `acme/rocket#${n}`); await frame().locator('.ph h1', { hasText: `#${n}` }).waitFor(); };
const tile = async (p = page) => {
  const el = frame(p).locator('.tile.mg'), btn = el.locator('button');
  return [await el.getAttribute('data-mg'), (await el.locator('.mgt b').innerText()).trim(), (await el.locator('.mgt small').innerText()).trim(), (await btn.count()) ? (await btn.innerText()).trim() : null];
};
// What was asked of GitHub that merges, makes ready or sets auto-merge (a thread resolved earlier is not one).
const mutations = () => { try { return fs.readFileSync(LOG, 'utf8').trim().split('\n').map((l) => JSON.parse(l).args).filter((a) => a.some((x) => /^query=mutation.*(mergePullRequest|ReadyForReview|PullRequestAutoMerge)/.test(x))).map((a) => a.join(' ')); } catch { return []; } };
const sheet = (p = page) => frame(p).locator('.sheet.mgs');

test('labels: under the title of a pull request and of an issue, in GitHub\'s colours, wrapping on a phone', async () => {
  const labels = (p = page) => frame(p).locator('.ph .labs .lb').evaluateAll((l) => l.map((e) => [e.textContent, e.style.getPropertyValue('--c')]));
  await rocket(43);
  assert.deepStrictEqual(await labels(), [['propulsion', '#d73a4a'], ['bot-deps', '#0e8a16'], ['automerge', '#fbca04']]);
  const box = (sel) => frame().locator(sel).first().boundingBox();
  const [meta, labs, tiles] = [await box('.ph .meta'), await box('.ph .labs'), await box('.ph .tiles')];
  assert.ok(meta.y + meta.height <= labs.y && labs.y + labs.height <= tiles.y, 'under the author line, above the checks');
  await rocket(44);
  assert.strictEqual(await count('.ph .labs'), 0, 'a pull request without labels has no empty line for them');
  await cli('gh', 'pr', 'kestrel-labs/courier#482');
  await frame().locator('.ph h1', { hasText: '#482' }).waitFor();
  assert.deepStrictEqual(await labels(), [['queue', '#5b8def']]);
  await cli('gh', 'issue', 'kestrel-labs/courier#467');
  await frame().locator('.ph h1', { hasText: '#467' }).waitFor();
  assert.deepStrictEqual(await labels(), [['bug', '#e5534b'], ['queue', '#5b8def'], ['P1', '#d9a441']]);

  // A narrow phone: the labels take the lines they need and nothing scrolls sideways; with the largest text
  // they, the tile and its button still end inside the screen.
  await rocket(40);
  const phone = await t.newPage({ viewport: { width: 360, height: 740 }, hasTouch: true }), F = frame(phone);
  await phone.evaluate(() => AM.phone('panes'));
  await F.locator('body.phone .ph h1', { hasText: '#40' }).waitFor();
  assert.deepStrictEqual(await labels(phone), [['propulsion', '#d73a4a'], ['needs a human', '#ededed']]);
  const inside = () => F.locator('.scr').evaluate(() => [...document.querySelectorAll('.ph .labs, .ph .lb, .tile.mg, .tile.mg .mgt, .tile.mg .btn')].every((e) => { const r = e.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; }));
  assert.deepStrictEqual([await F.locator('.scr').evaluate((s) => s.scrollWidth <= s.clientWidth), await inside()], [true, true]);
  await F.locator(':root').evaluate((r) => r.style.setProperty('--ts', '1.6'));
  assert.strictEqual(await inside(), true, 'at 160%');
  await phone.context().close();
  clean();
});

test('the Merge tile: what stands in the way, in words, and a button only for what can be done', async () => {
  const states = {};
  for (const n of [41, 42, 45, 47, 48, 44, 40, 43]) { await rocket(n); states[n] = await tile(); }
  assert.deepStrictEqual(states, {
    40: ['draft', 'This is a draft', 'Mark it ready for review before it can merge', 'Ready for review…'],
    41: ['conflicts', 'Conflicts with main', 'Resolve them on the branch, then merge', null],
    42: ['checks', 'A required check is failing', 'lint', null],
    43: ['ready', 'Ready to merge', 'Squash and merge into main', 'Merge…'],
    44: ['running', 'A required check is still running', 'unit', 'Enable auto-merge…'],
    45: ['review', 'A review is required', 'main does not take it before that', 'Enable auto-merge…'],
    47: ['behind', 'Behind main', 'main takes only branches that are up to date: update the branch first', null],
    48: ['unstable', 'Can merge', '1 check failing: main does not require it', 'Merge…'],
  });
  await cli('gh', 'pr', 'kestrel-labs/courier#482');
  await frame().locator('.ph h1', { hasText: '#482' }).waitFor();
  assert.deepStrictEqual((await tile()).slice(0, 2), ['changes', 'Changes were requested']);
  assert.deepStrictEqual(mutations(), [], 'looking merges nothing');
  clean();
});

test('a merge: the repository\'s methods, the commit\'s words, a confirm that says what will happen; then Merged, here and in the list', async () => {
  // The list first, so that it is there to be seen again: every one of them open, as GitHub's search has them.
  await cli('gh', 'prs', 'acme/rocket', '--search', 'head:rocket/');
  const row = (n) => frame().locator(`[data-a=open-pr][data-n="${n}"] .chips`).innerText();
  await until(async () => (await count('[data-a=open-pr]')) === 9, 'the nine of them');
  assert.match(await row(43), /Approved/);

  await rocket(43);
  await frame().locator('.tile.mg [data-a=merge]').click();
  await sheet().waitFor();
  // The methods are the repository's: a merge commit and a squash, no rebase; the viewer's usual one is picked.
  assert.deepStrictEqual(await sheet().locator('.kind b').allInnerTexts(), ['Create a merge commit', 'Squash and merge']);
  assert.strictEqual(await sheet().locator('.kind.on b').innerText(), 'Squash and merge');
  const title = sheet().locator('input[data-a=mg-title]'), body = sheet().locator('textarea[data-a=mg-body]');
  assert.deepStrictEqual([await title.inputValue(), await body.inputValue()], ['Name the thrust constant (#43)', '* Double the thrust\n\n* Say why'], 'the commit GitHub would write, to edit');
  // Each method keeps its own words.
  await sheet().locator('.kind', { hasText: 'Create a merge commit' }).click();
  assert.deepStrictEqual([await title.inputValue(), await body.inputValue()], ['Merge pull request #43 from acme/rocket/change-43', 'Name the thrust constant']);
  await sheet().locator('.kind', { hasText: 'Squash and merge' }).click();
  await title.fill('Name the thrust constant THRUST (#43)');
  await title.press('Enter');
  assert.strictEqual(await sheet().locator('[data-a=mg-submit]').count(), 0, 'Enter in the title merges nothing');
  await body.fill('A bare 2 said nothing.');
  await sheet().locator('[data-a=mg-del]').click();
  assert.strictEqual(await sheet().locator('[data-a=mg-del]').getAttribute('aria-checked'), 'true');
  assert.deepStrictEqual(mutations(), [], 'nothing yet');

  // The confirm: who, into what, how, the branch, that it cannot be undone, and the commit as it will be.
  await sheet().locator('[data-a=mg-next]').click();
  const said = await sheet().locator('.shb').innerText();
  assert.match(said, /Squash and merge: rocket #43/);
  assert.match(said, /Merges as octo-tester into main of acme\/rocket, now/);
  assert.match(said, /The 2 commits become one on main/);
  assert.match(said, /The branch rocket\/change-43 is deleted/);
  assert.match(said, /cannot be undone from here/);
  assert.match(said, /Name the thrust constant THRUST \(#43\)\s+A bare 2 said nothing\./);
  // Back keeps what was written.
  await sheet().locator('[data-a=mg-back]').click();
  assert.strictEqual(await title.inputValue(), 'Name the thrust constant THRUST (#43)');
  await sheet().locator('[data-a=mg-next]').click();
  assert.deepStrictEqual(mutations(), [], 'still nothing: only the last button merges');

  // GitHub refuses (a push since the page was read): what it said stays in the sheet, nothing is merged, and
  // the sheet does not offer to merge the commits the user has not seen.
  fs.writeFileSync(STATE, JSON.stringify({ ...posted(), rocket: { 43: { head: 'e'.repeat(40) } } }));
  await sheet().locator('[data-a=mg-submit]').click();
  await until(async () => /GitHub refused: Head branch was modified\. Review and try the merge again\. New commits were pushed since you opened this/.test(await sheet().locator('.note').innerText()), 'the refusal is said in the sheet');
  assert.strictEqual(await sheet().locator('[data-a=mg-submit]').isDisabled(), true, 'its button waits');
  assert.strictEqual(posted().rocket[43].merged, undefined);
  assert.strictEqual(await count('.pill.merged'), 0);
  await page.keyboard.press('Escape');
  await until(async () => (await sheet().count()) === 0, 'Escape closes it');

  // Opened again, on the head that is there now, with the words written again: merged.
  await frame().locator('.tile.mg [data-a=merge]').click();
  await title.fill('Name the thrust constant THRUST (#43)');
  await body.fill('A bare 2 said nothing.');
  await sheet().locator('[data-a=mg-del]').click();
  await sheet().locator('[data-a=mg-next]').click();
  await sheet().locator('[data-a=mg-submit]').click();
  await until(() => !!(posted().rocket[43] || {}).merged, 'the merge reached GitHub');
  const m = mutations().filter((x) => /mergePullRequest/.test(x));
  assert.strictEqual(m.length, 2, 'the one refused and the one that merged');
  assert.ok(m[1].includes(`-f id=PR_rocket_43 -f method=SQUASH -f sha=${'e'.repeat(40)} -f title=Name the thrust constant THRUST (#43) -f body=A bare 2 said nothing.`), m[1].slice(-200));
  await until(() => (posted().deleted || []).join() === 'rocket/change-43', 'and its branch went after it');
  await toast(/Merged, and the branch is deleted/);
  await frame().locator('.ph .pill.merged').waitFor();
  assert.strictEqual(await sheet().count(), 0, 'the sheet is gone');
  assert.strictEqual(await count('.tile.mg'), 0, 'nothing left to merge');
  assert.match(await text('.scr'), /You merged this into main/);
  assert.strictEqual(await count('.tabs [data-a=review]'), 0, 'and nothing left to review');

  // The list, shown again: it says Merged, though GitHub's search has not heard yet.
  await cli('gh', 'prs', 'acme/rocket', '--search', 'head:rocket/');
  await until(async () => /Merged/.test(await row(43)), 'the row of #43 says Merged');
  assert.match(await row(41), /Approved/, 'the others are as they were');
  clean();
});

test('a draft: Ready for review asks first; auto-merge is turned on and off the same way', async () => {
  await rocket(40);
  assert.strictEqual(await count('.ph .pill.draft'), 1);
  const before = mutations().length;
  await frame().locator('.tile.mg [data-a=merge]').click();
  await sheet().waitFor();
  const said = await sheet().locator('.shb').innerText();
  assert.match(said, /Ready for review: rocket #40/);
  assert.match(said, /Marks it as octo-tester: it stops being a draft/);
  assert.match(said, /Nothing is merged/);
  await sheet().locator('.shh [data-a=mg-close]').click();
  assert.deepStrictEqual([await sheet().count(), mutations().length], [0, before], 'closed: nothing was asked of GitHub');
  await frame().locator('.tile.mg [data-a=merge]').click();
  await sheet().locator('[data-a=mg-submit]').click();
  await until(() => !!(posted().rocket[40] || {}).ready, 'GitHub was told');
  assert.match(mutations().at(-1), /markPullRequestReadyForReview.* -f id=PR_rocket_40$/);
  await toast(/Ready for review/);
  await frame().locator('.ph .pill.open').waitFor();
  assert.deepStrictEqual(await tile(), ['ready', 'Ready to merge', 'Squash and merge into main', 'Merge…'], 'and now it can merge, when the user says so');
  assert.strictEqual((posted().rocket[40] || {}).merged, undefined, 'making it ready merged nothing');

  // Auto-merge: checks still running, and the repository allows it.
  await rocket(44);
  await frame().locator('.tile.mg [data-a=merge]').click();
  await sheet().waitFor();
  assert.match(await sheet().locator('.shb').innerText(), /GitHub merges rocket #44 by itself once its reviews and required checks are in/);
  assert.strictEqual(await sheet().locator('[data-a=mg-del]').count(), 0, 'the branch is the repository\'s business then');
  await sheet().locator('[data-a=mg-next]').click();
  assert.match(await sheet().locator('.shb').innerText(), /Auto-merge: rocket #44[\s\S]*by itself, once its reviews and required checks are in\. Not now\.[\s\S]*You can turn it off until it merges/);
  assert.strictEqual((await sheet().locator('[data-a=mg-submit]').innerText()).trim(), 'Enable auto-merge');
  await sheet().locator('[data-a=mg-submit]').click();
  await until(() => !!(posted().rocket[44] || {}).auto, 'auto-merge is on at GitHub');
  assert.match(mutations().at(-1), /enablePullRequestAutoMerge.* -f id=PR_rocket_44 -f method=SQUASH -f sha=a{40} -f title=Log every stage separation \(#44\) -f body=\* Double the thrust\n\n\* Say why$/);
  await until(async () => (await tile())[0] === 'auto', 'the tile says it is on');
  assert.deepStrictEqual(await tile(), ['auto', 'Auto-merge is on', 'Squash and merge, set by octo-tester: GitHub merges it once it can', 'Disable auto-merge…']);
  assert.strictEqual(await count('.ph .pill.open'), 1, 'still open: nothing merged');
  await frame().locator('.tile.mg [data-a=merge]').click();
  assert.match(await sheet().locator('.shb').innerText(), /Disable auto-merge: rocket #44[\s\S]*no longer merges by itself/);
  await sheet().locator('[data-a=mg-submit]').click();
  await until(() => (posted().rocket[44] || {}).auto === null, 'and off again');
  await until(async () => (await tile())[3] === 'Enable auto-merge…', 'the tile offers it again');
  clean();
});

test('on a phone: the tile under the header, the sheet from the bottom; a repository that only squashes and deletes the branch itself', async () => {
  await rocket(46);
  const phone = await t.newPage({ viewport: PHONE, hasTouch: true }), F = frame(phone), sh = sheet(phone);
  await phone.evaluate(() => AM.phone('panes'));
  await F.locator('body.phone .ph h1', { hasText: '#46' }).waitFor();
  assert.deepStrictEqual(await tile(phone), ['ready', 'Ready to merge', 'Squash and merge into main', 'Merge…']);
  // Nothing scrolls sideways, every part ends inside the screen, and the sheet with its buttons is all on it.
  const fits = () => F.locator('.scr').evaluate((s) => [s.scrollWidth <= s.clientWidth, [...document.querySelectorAll('.tile.mg, .tile.mg .btn, .sheet, .sheet .btn, .sheet .kind, .sheet .opt, .sheet .comp')].every((e) => { const r = e.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; })
    && [...document.querySelectorAll('.sheet, .sheet .shf .btn')].every((e) => { const r = e.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight + 1; })]);
  assert.deepStrictEqual(await fits(), [true, true]);
  assert.ok((await F.locator('.tile.mg .btn').boundingBox()).height >= 40, 'a button a thumb can hit');
  await first(F.locator('.tile.mg [data-a=merge]'), async () => (await sh.count()) === 1, 'the sheet opens');
  assert.deepStrictEqual(await sh.locator('.kind b').allInnerTexts(), ['Squash and merge'], 'the only method the repository allows');
  assert.match(await sh.locator('.lab').first().innerText(), /the only way rocket allows/i);
  assert.match(await sh.locator('.opt').innerText(), /Delete the branch\s+rocket deletes rocket\/change-46 after every merge/);
  assert.strictEqual(await sh.locator('[data-a=mg-del]').count(), 0, 'not a choice here: the repository does it');
  assert.strictEqual(await sh.locator('input[data-a=mg-title]').evaluate((e) => getComputedStyle(e).fontSize), '16px', 'the field does not zoom the page');
  await until(async () => (await fits()).every(Boolean), 'the sheet, once it has come up, is all on the screen');
  await sh.locator('[data-a=mg-next]').click();
  assert.match(await sh.locator('.shb').innerText(), /The branch rocket\/change-46 is deleted: the repository does it after every merge/);
  await until(async () => (await fits()).every(Boolean), 'and so is the confirm');
  await sh.locator('[data-a=mg-submit]').click();
  await until(() => !!(posted().rocket[46] || {}).merged, 'merged from the phone');
  assert.ok(!(posted().deleted || []).includes('rocket/change-46'), 'the pane deleted no branch: GitHub does');
  await F.locator('.ph .pill.merged').waitFor();
  assert.strictEqual(await count('.tile.mg', phone), 0);
  await phone.context().close();
  clean();
});
