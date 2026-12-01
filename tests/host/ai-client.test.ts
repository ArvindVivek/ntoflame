// Tests the Claude client in replay mode and in live mode with an injected fetch. No network, no key.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AiError, complete, replyKey } from "../../host/src/ai/client.ts";
import type { AiRequest } from "../../host/src/ai/client.ts";

let dir = "";
before(() => {
  dir = mkdtempSync(join(tmpdir(), "ntoflame-ai-"));
});
after(() => {
  rmSync(dir, { recursive: true, force: true });
});

const req: AiRequest = { prompt: "explain", version: "v1", system: "You are terse.", input: "report text" };

test("replyKey: stable, readable prefix, 16 hex chars", () => {
  const k = replyKey(req);
  assert.match(k, /^explain\.v1-[0-9a-f]{16}$/);
  assert.equal(replyKey({ ...req }), k);
  assert.equal(replyKey({ ...req, maxTokens: 5 }), k); // the token limit is not part of the key
});

test("replyKey: changes with prompt, version, system and input", () => {
  const base = replyKey(req);
  assert.notEqual(replyKey({ ...req, prompt: "tune" }), base);
  assert.notEqual(replyKey({ ...req, version: "v2" }), base);
  assert.notEqual(replyKey({ ...req, system: "You are chatty." }), base);
  assert.notEqual(replyKey({ ...req, input: "other report" }), base);
});

test("replyKey: fields are separated, so moving text between them changes the key", () => {
  const a = replyKey({ prompt: "p", version: "v1", system: "ab", input: "c" });
  const b = replyKey({ prompt: "p", version: "v1", system: "a", input: "bc" });
  assert.notEqual(a, b);
});

test("replay (the default): reads the recorded reply file", async () => {
  writeFileSync(
    join(dir, `${replyKey(req)}.json`),
    JSON.stringify({ promptId: "explain.v1", model: "claude-opus-5-5", text: "recorded answer" }),
  );
  const res = await complete(req, { repliesDir: dir });
  assert.deepEqual(res, { text: "recorded answer", model: "claude-opus-5-5", promptId: "explain.v1", origin: "replay" });
});

test("replay miss: NO_REPLY names the file it looked for", async () => {
  const other = { ...req, input: "never recorded" };
  await assert.rejects(complete(other, { repliesDir: dir }), (e: unknown) => {
    return e instanceof AiError && e.code === "NO_REPLY" && e.message.includes(`${replyKey(other)}.json`);
  });
});

test("replay: a damaged reply file gives BAD_RESPONSE", async () => {
  const bad = { ...req, input: "damaged" };
  writeFileSync(join(dir, `${replyKey(bad)}.json`), "{not json");
  await assert.rejects(complete(bad, { repliesDir: dir }), (e: unknown) => e instanceof AiError && e.code === "BAD_RESPONSE");
  const noText = { ...req, input: "no text" };
  writeFileSync(join(dir, `${replyKey(noText)}.json`), JSON.stringify({ model: "m" }));
  await assert.rejects(complete(noText, { repliesDir: dir }), (e: unknown) => e instanceof AiError && e.code === "BAD_RESPONSE");
});

test("replay never calls fetch, even when one is supplied", async () => {
  let called = 0;
  const fetchImpl = (async () => {
    called++;
    return new Response("");
  }) as typeof fetch;
  await complete(req, { repliesDir: dir, fetchImpl });
  assert.equal(called, 0);
});

interface Seen {
  url: string;
  init: RequestInit;
}

function fakeFetch(status: number, body: unknown, seen: Seen[] = []): typeof fetch {
  return (async (url: string | URL | Request, init?: RequestInit) => {
    seen.push({ url: String(url), init: init ?? {} });
    return new Response(typeof body === "string" ? body : JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
}

const okBody = {
  id: "msg_1",
  type: "message",
  role: "assistant",
  model: "claude-opus-5-5",
  stop_reason: "end_turn",
  content: [
    { type: "thinking", thinking: "" },
    { type: "text", text: "first " },
    { type: "text", text: "second" },
  ],
};

test("live: needs a key", async () => {
  const saved = process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
  try {
    await assert.rejects(complete(req, { mode: "live", fetchImpl: fakeFetch(200, okBody) }), (e: unknown) => {
      return e instanceof AiError && e.code === "NO_KEY";
    });
  } finally {
    if (saved !== undefined) process.env.ANTHROPIC_API_KEY = saved;
  }
});

test("live: sends the right URL, headers and body, and joins the text blocks", async () => {
  const seen: Seen[] = [];
  const res = await complete(
    { ...req, maxTokens: 1234 },
    { mode: "live", apiKey: "sk-test-123", fetchImpl: fakeFetch(200, okBody, seen), repliesDir: dir },
  );
  assert.deepEqual(res, { text: "first second", model: "claude-opus-5-5", promptId: "explain.v1", origin: "live" });
  assert.equal(seen.length, 1);
  assert.equal(seen[0]!.url, "https://api.anthropic.com/v1/messages");
  assert.equal(seen[0]!.init.method, "POST");
  const headers = seen[0]!.init.headers as Record<string, string>;
  assert.equal(headers["x-api-key"], "sk-test-123");
  assert.equal(headers["anthropic-version"], "2023-06-01");
  assert.equal(headers["content-type"], "application/json");
  assert.deepEqual(JSON.parse(String(seen[0]!.init.body)), {
    model: "claude-opus-5-5",
    max_tokens: 1234,
    system: "You are terse.",
    messages: [{ role: "user", content: "report text" }],
  });
});

test("live: the model option overrides the default and the token limit has a default", async () => {
  const seen: Seen[] = [];
  await complete(req, { mode: "live", apiKey: "k", model: "claude-sonnet-5-5", fetchImpl: fakeFetch(200, okBody, seen) });
  const body = JSON.parse(String(seen[0]!.init.body)) as { model: string; max_tokens: number };
  assert.equal(body.model, "claude-sonnet-5-5");
  assert.equal(body.max_tokens, 16000);
});

test("live: reads the key from ANTHROPIC_API_KEY when none is passed", async () => {
  const saved = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_API_KEY = "sk-from-env";
  try {
    const seen: Seen[] = [];
    await complete(req, { mode: "live", fetchImpl: fakeFetch(200, okBody, seen) });
    assert.equal((seen[0]!.init.headers as Record<string, string>)["x-api-key"], "sk-from-env");
  } finally {
    if (saved === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = saved;
  }
});

test("live: a non-2xx answer maps to HTTP with the status and the API's message, never the key", async () => {
  const key = "sk-secret-do-not-print";
  const err = { type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } };
  await assert.rejects(complete(req, { mode: "live", apiKey: key, fetchImpl: fakeFetch(401, err) }), (e: unknown) => {
    return (
      e instanceof AiError &&
      e.code === "HTTP" &&
      e.status === 401 &&
      e.message.includes("401") &&
      e.message.includes("invalid x-api-key") &&
      !e.message.includes(key)
    );
  });
  // A body that is not JSON still gives HTTP with the status.
  await assert.rejects(complete(req, { mode: "live", apiKey: key, fetchImpl: fakeFetch(503, "upstream down") }), (e: unknown) => {
    return e instanceof AiError && e.code === "HTTP" && e.status === 503 && !e.message.includes(key);
  });
});

test("live: a network failure maps to HTTP without a status", async () => {
  const fetchImpl = (async () => {
    throw new TypeError("fetch failed");
  }) as typeof fetch;
  await assert.rejects(complete(req, { mode: "live", apiKey: "k", fetchImpl, retryDelayMs: 0 }), (e: unknown) => {
    return e instanceof AiError && e.code === "HTTP" && e.status === undefined && /fetch failed/.test(e.message);
  });
});

test("live: a transport failure is tried again, twice at most, and an API error never is", async () => {
  let calls = 0;
  const flaky = (async () => {
    calls++;
    if (calls < 3) throw new TypeError("fetch failed");
    return fakeFetch(200, okBody)("x");
  }) as unknown as typeof fetch;
  const ok = await complete(req, { mode: "live", apiKey: "k", fetchImpl: flaky, retryDelayMs: 0 });
  assert.equal(calls, 3);
  assert.equal(ok.origin, "live");

  let down = 0;
  const never = (async () => {
    down++;
    throw new TypeError("fetch failed");
  }) as typeof fetch;
  await assert.rejects(complete(req, { mode: "live", apiKey: "k", fetchImpl: never, retryDelayMs: 0 }));
  assert.equal(down, 3);

  let answered = 0;
  const refused = (async (...a: Parameters<typeof fetch>) => {
    answered++;
    return fakeFetch(503, "upstream down")(a[0] as string);
  }) as unknown as typeof fetch;
  await assert.rejects(complete(req, { mode: "live", apiKey: "k", fetchImpl: refused, retryDelayMs: 0 }));
  assert.equal(answered, 1);
});

test("live: refusals, cut-off answers and empty replies map to BAD_RESPONSE", async () => {
  const bad = (e: unknown) => e instanceof AiError && e.code === "BAD_RESPONSE";
  await assert.rejects(complete(req, { mode: "live", apiKey: "k", fetchImpl: fakeFetch(200, { ...okBody, stop_reason: "refusal" }) }), bad);
  await assert.rejects(complete(req, { mode: "live", apiKey: "k", fetchImpl: fakeFetch(200, { ...okBody, stop_reason: "max_tokens" }) }), bad);
  await assert.rejects(complete(req, { mode: "live", apiKey: "k", fetchImpl: fakeFetch(200, { ...okBody, content: [] }) }), bad);
  await assert.rejects(complete(req, { mode: "live", apiKey: "k", fetchImpl: fakeFetch(200, "not json") }), bad);
});

test("live with saveReply writes a file that replay then reads back", async () => {
  const saveDir = join(dir, "saved");
  const r = { ...req, input: "to be saved" };
  const live = await complete(r, { mode: "live", apiKey: "k", fetchImpl: fakeFetch(200, okBody), repliesDir: saveDir, saveReply: true });
  const file = join(saveDir, `${replyKey(r)}.json`);
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { promptId: "explain.v1", model: "claude-opus-5-5", text: "first second" });
  const replayed = await complete(r, { repliesDir: saveDir });
  assert.equal(replayed.text, live.text);
  assert.equal(replayed.origin, "replay");
});

test("live without saveReply writes nothing", async () => {
  const saveDir = join(dir, "not-saved");
  const r = { ...req, input: "not saved" };
  await complete(r, { mode: "live", apiKey: "k", fetchImpl: fakeFetch(200, okBody), repliesDir: saveDir });
  assert.equal(existsSync(join(saveDir, `${replyKey(r)}.json`)), false);
});
