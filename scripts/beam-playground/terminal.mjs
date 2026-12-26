/* Asking the person at the window, in lines. What is typed at `secret` never reaches the screen: only how long it was does. */
import { createInterface } from 'node:readline';

export class Stopped extends Error {}
export function createTerminal({ input = process.stdin, output = process.stdout } = {}) {
  const say = (...lines) => { for (const l of lines.length ? lines : ['']) output.write(`${l}\n`); };
  let reader = null, ended = false, stopped = false; const kept = [], waiting = [];
  const give = (line) => { const w = waiting.shift(); if (w) w.ok(line); else kept.push(line); };
  const open = () => { if (reader || ended) return; reader = createInterface({ input, terminal: false }); reader.on('line', give); reader.on('close', () => { reader = null; ended = true; for (const w of waiting.splice(0)) w.no(new Stopped('the window was closed')); }); };
  const line = () => new Promise((ok, no) => { if (stopped) { no(new Stopped('stopped')); return; } if (kept.length) { ok(kept.shift()); return; } if (ended) { no(new Stopped('the window was closed')); return; } waiting.push({ ok, no }); open(); });
  const quiet = (on) => { if (input.isTTY) input.setRawMode(on); };
  /** one key at a time, and none of them shown */
  const raw = () => new Promise((ok, no) => {
    let text = ''; input.setEncoding('utf8');
    const end = (fn) => { input.off('data', hear); input.pause(); output.write('\n'); fn(); };
    const hear = (part) => { for (const c of part.replaceAll(/\u001b\[20[01]~/g, '')) {   // the marks a terminal puts around what is pasted
      if (c === '\u0003') { end(() => no(new Stopped('stopped'))); return; }
      if (c === '\r' || c === '\n') { end(() => ok(text)); return; }
      if (c === '\u007f' || c === '\b') text = text.slice(0, -1); else if (c >= ' ') text += c;
    } };
    input.on('data', hear); input.resume();
  });
  return {
    say,
    async ask(question) { quiet(false); output.write(question); return (await line()).trim(); },
    async secret(question) {
      quiet(true);   // before the question is there to be answered, and until something else is asked: what comes early, or twice, is not shown either
      output.write(question); if (!input.isTTY) return line();
      if (reader) { reader.removeAllListeners('close'); reader.close(); reader = null; }
      return raw();
    },
    /** what is typed while something else is waited for → { typed: Promise, end() } */
    listen() { let stop; const p = new Promise((ok, no) => { stop = { ok, no }; if (kept.length) ok(kept.shift()); else if (!ended) { waiting.push(stop); open(); } }); p.catch(() => {}); return { typed: p, end() { const i = waiting.indexOf(stop); if (i >= 0) waiting.splice(i, 1); } }; },
    /** Ctrl-C, or the window closed: whatever is asked or waited for ends */
    stop() { stopped = true; for (const w of waiting.splice(0)) w.no(new Stopped('stopped')); },
    get stopped() { return stopped; },
    close() { quiet(false); if (reader) { reader.removeAllListeners('close'); reader.close(); reader = null; } input.pause?.(); },
  };
}
