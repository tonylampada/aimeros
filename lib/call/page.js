// A call whose replies the browser speaks (Settings → Voice, "Browser voice": `tts.engine` is 'browser'). The
// server then has no audio to send the phone, so it asks the page of the device that is in the call to say the
// text with its own speech synthesis, over the live socket:
//
//   server → page   { type: 'call.say', id, runs: [{ text, lang, speed }] }   say this
//                   { type: 'call.hush', id }                                  stop saying it
//   page → server   { type: 'call.voice', id, state: 'taken' }                 I have it, and I am saying it
//                   { type: 'call.voice', id, state: 'ended' }                 it was said to its end
//                   { type: 'call.voice', id, state: 'failed', error }         this browser could not say it
//                   { type: 'call.voice', state: 'here' }                      a page with a call is alive (again)
//
// A page that is frozen (the screen locked, the app behind) takes nothing and says nothing: `say` then rejects
// with `absent`, and the call keeps the reply for when a page is `here`.

// create({ tell, take, perChar, slack }) → { say(device, runs, signal), report(device, msg) }.
// `tell(device, msg)` sends a message to the live pages of a device and answers how many there were. `take` is
// how long a page has to say it took the text; `perChar` and `slack` bound how long saying it may last.
function create({ tell, take = 4000, perChar = 150, slack = 15000 }) {
  const asked = new Map(); // id → { device, taken(), ended(), failed(error) }
  let n = 0;

  function say(device, runs, signal) {
    const id = `${Date.now().toString(36)}-${++n}`;
    return new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(signal.reason);
      let timer;
      const done = (settle, value) => {
        clearTimeout(timer);
        asked.delete(id);
        signal?.removeEventListener('abort', silenced);
        settle(value);
      };
      const hush = () => tell(device, { type: 'call.hush', id });
      const absent = (why) => { hush(); done(reject, Object.assign(new Error(why), { absent: true })); };
      function silenced() { hush(); done(reject, signal.reason); }
      signal?.addEventListener('abort', silenced, { once: true });
      const length = runs.reduce((sum, run) => sum + run.text.length, 0);
      asked.set(id, {
        device,
        // It may still freeze half way through: the text's length bounds the wait.
        taken() { clearTimeout(timer); timer = setTimeout(() => absent('the page stopped answering'), length * perChar + slack); },
        ended() { done(resolve); },
        failed(error) { done(reject, Object.assign(new Error(error || 'This browser could not speak.'), { voice: true })); },
      });
      if (!tell(device, { type: 'call.say', id, runs })) return absent('no page of this device is open');
      timer = setTimeout(() => absent('the page did not answer'), take);
    });
  }

  // What a page says of a text it was asked to say. Only the device that was asked is heard.
  function report(device, msg) {
    const ask = asked.get(msg.id);
    if (!ask || ask.device !== device) return;
    if (msg.state === 'taken') ask.taken();
    else if (msg.state === 'ended') ask.ended();
    else if (msg.state === 'failed') ask.failed(typeof msg.error === 'string' ? msg.error.slice(0, 200) : '');
  }

  return { say, report };
}

module.exports = { create };
