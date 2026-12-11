// Minimal Chrome DevTools Protocol client for the take: the browser is a plain Chromium window on the take's
// X display, driven by the real (xdotool) pointer and keyboard. This helper only loads pages and reads where
// things are, so the pointer knows where to go. No automation flag is set and nothing is clicked from here.
//
//   node cdp.mjs <port> nav <url>      load a page in the window's tab and wait until it has loaded
//   node cdp.mjs <port> eval <expr>    evaluate an expression in the page; prints its value as JSON
//   node cdp.mjs <port> wait <expr> [s] poll until the expression is truthy (default 10 s); prints its value
const [port, cmd, arg, waitS] = process.argv.slice(2);
if (!port || !cmd || arg === undefined) {
  console.error('usage: node cdp.mjs <port> nav|eval|wait <arg>');
  process.exit(2);
}

async function pageSocket() {
  const end = Date.now() + 15000;
  for (;;) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const page = list.find((t) => t.type === 'page');
      if (page) return page.webSocketDebuggerUrl;
    } catch {
      // the browser is still starting
    }
    if (Date.now() > end) throw new Error(`no page on the DevTools port ${port}`);
    await new Promise((r) => setTimeout(r, 200));
  }
}

const ws = new WebSocket(await pageSocket());
await new Promise((ok, fail) => {
  ws.onopen = ok;
  ws.onerror = () => fail(new Error('DevTools socket failed'));
});
let seq = 0;
const waiting = new Map();
const listeners = [];
ws.onmessage = (m) => {
  const msg = JSON.parse(String(m.data));
  if (msg.id && waiting.has(msg.id)) {
    const { ok, fail } = waiting.get(msg.id);
    waiting.delete(msg.id);
    if (msg.error) fail(new Error(msg.error.message));
    else ok(msg.result);
  } else if (msg.method) for (const l of listeners) l(msg);
};
const send = (method, params = {}) =>
  new Promise((ok, fail) => {
    const id = ++seq;
    waiting.set(id, { ok, fail });
    ws.send(JSON.stringify({ id, method, params }));
  });
const evaluate = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? 'evaluation failed');
  return r.result.value;
};

try {
  if (cmd === 'nav') {
    await send('Page.enable');
    const loaded = new Promise((ok) => listeners.push((m) => m.method === 'Page.loadEventFired' && ok()));
    await send('Page.navigate', { url: arg });
    await Promise.race([loaded, new Promise((_, fail) => setTimeout(() => fail(new Error('page did not load in 15 s')), 15000).unref())]);
    // Two animation frames: the page's own script has laid the graph out and it has been painted.
    await evaluate('new Promise((r) => { requestAnimationFrame(() => requestAnimationFrame(() => r(1))); setTimeout(() => r(1), 400); })');
  } else if (cmd === 'eval') {
    console.log(JSON.stringify(await evaluate(arg)));
  } else if (cmd === 'wait') {
    const end = Date.now() + 1000 * Number(waitS ?? 10);
    for (;;) {
      const v = await evaluate(arg);
      if (v) {
        console.log(JSON.stringify(v));
        break;
      }
      if (Date.now() > end) throw new Error(`timed out waiting for ${arg}`);
      await new Promise((r) => setTimeout(r, 100));
    }
  } else throw new Error(`unknown command ${cmd}`);
} catch (e) {
  console.error(`cdp: ${e.message}`);
  process.exitCode = 1;
} finally {
  ws.close();
}
