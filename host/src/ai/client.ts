// The one Claude client. Two modes:
//   "replay" (default, and the only mode tests use): the answer comes from a
//            recorded reply file in tests/fixtures/ai/, chosen by a hash of the
//            prompt name, version, system text and input. No key, no network.
//   "live":  one plain POST to the Messages API (no SDK, so the host has no
//            runtime dependencies). Needs ANTHROPIC_API_KEY.
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export interface AiRequest {
  prompt: string; // e.g. "explain"
  version: string; // e.g. "v1"
  system: string;
  input: string;
  maxTokens?: number;
}

export interface AiOptions {
  mode?: "replay" | "live";
  model?: string; // default "claude-opus-5-5"
  repliesDir?: string; // default <repo>/tests/fixtures/ai
  apiKey?: string; // default process.env.ANTHROPIC_API_KEY
  fetchImpl?: typeof fetch;
  saveReply?: boolean; // live: also write the reply file so it can be replayed later
  transportRetries?: number; // live: extra tries when no answer arrives at all (default 2); an answer, even an error, is never retried
  retryDelayMs?: number; // default 2000
}

export interface AiResult {
  text: string;
  model: string;
  promptId: string; // "explain.v1"
  origin: "replay" | "live";
}

export type AiErrorCode = "NO_REPLY" | "NO_KEY" | "HTTP" | "BAD_RESPONSE";

export class AiError extends Error {
  readonly code: AiErrorCode;
  readonly status: number | undefined; // HTTP status when the API answered
  constructor(code: AiErrorCode, message: string, status?: number) {
    super(message);
    this.name = "AiError";
    this.code = code;
    this.status = status;
  }
}

export const DEFAULT_MODEL = "claude-opus-5-5";
const API_URL = "https://api.anthropic.com/v1/messages";
const API_VERSION = "2023-06-01";
// This model thinks before it answers and that thinking counts against
// max_tokens, so a small cap would cut the visible answer short.
const DEFAULT_MAX_TOKENS = 16000;

const defaultRepliesDir = fileURLToPath(new URL("../../../tests/fixtures/ai/", import.meta.url));

interface ReplyFile {
  promptId: string;
  model: string;
  text: string;
}

export function replyKey(req: AiRequest): string {
  const digest = createHash("sha256")
    .update(`${req.prompt}\n${req.version}\n${req.system}\n${req.input}`)
    .digest("hex")
    .slice(0, 16);
  return `${req.prompt}.${req.version}-${digest}`;
}

export async function complete(req: AiRequest, opts: AiOptions = {}): Promise<AiResult> {
  const dir = opts.repliesDir ?? defaultRepliesDir;
  const promptId = `${req.prompt}.${req.version}`;
  return (opts.mode ?? "replay") === "live" ? completeLive(req, opts, dir, promptId) : completeReplay(req, dir, promptId);
}

async function completeReplay(req: AiRequest, dir: string, promptId: string): Promise<AiResult> {
  const file = join(dir, `${replyKey(req)}.json`);
  let raw: string;
  try {
    raw = await readFile(file, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") {
      throw new AiError(
        "NO_REPLY",
        `No recorded reply for this input. Looked for ${file}. Run with live mode once to record it, or check that the prompt and the report have not changed since it was recorded.`,
      );
    }
    throw e;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new AiError("BAD_RESPONSE", `The recorded reply ${file} is not valid JSON.`);
  }
  const r = parsed as Partial<ReplyFile> | null;
  if (r === null || typeof r !== "object" || typeof r.text !== "string" || typeof r.model !== "string") {
    throw new AiError("BAD_RESPONSE", `The recorded reply ${file} is missing its "model" or "text" field.`);
  }
  return { text: r.text, model: r.model, promptId, origin: "replay" };
}

async function completeLive(req: AiRequest, opts: AiOptions, dir: string, promptId: string): Promise<AiResult> {
  const apiKey = opts.apiKey ?? process.env.ANTHROPIC_API_KEY;
  if (apiKey === undefined || apiKey === "") {
    throw new AiError("NO_KEY", "Live mode needs an API key. Set ANTHROPIC_API_KEY.");
  }
  const model = opts.model ?? DEFAULT_MODEL;
  const doFetch = opts.fetchImpl ?? fetch;

  let res: Response | undefined;
  const tries = 1 + (opts.transportRetries ?? 2);
  for (let attempt = 1; res === undefined; attempt++) {
    try {
      res = await doFetch(API_URL, {
        method: "POST",
        headers: {
          "x-api-key": apiKey,
          "anthropic-version": API_VERSION,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          model,
          max_tokens: req.maxTokens ?? DEFAULT_MAX_TOKENS,
          system: req.system,
          messages: [{ role: "user", content: req.input }],
        }),
      });
    } catch (e) {
      // Only a failure to get any answer is tried again. Whatever the API says, even an error, is final.
      if (attempt >= tries) throw new AiError("HTTP", `Could not reach the API: ${(e as Error).message}`);
      await new Promise((done) => setTimeout(done, opts.retryDelayMs ?? 2000));
    }
  }

  const bodyText = await res.text();
  let body: unknown;
  try {
    body = JSON.parse(bodyText);
  } catch {
    body = undefined;
  }

  if (!res.ok) {
    const apiMessage = (body as { error?: { message?: unknown } } | undefined)?.error?.message;
    const detail = typeof apiMessage === "string" && apiMessage !== "" ? apiMessage : res.statusText || "no details";
    throw new AiError("HTTP", `The API answered ${res.status}: ${detail}`, res.status);
  }

  const msg = body as { content?: unknown; stop_reason?: unknown; model?: unknown } | undefined;
  if (msg === undefined || msg === null || !Array.isArray(msg.content)) {
    throw new AiError("BAD_RESPONSE", "The API reply had no content.");
  }
  if (msg.stop_reason === "refusal") {
    throw new AiError("BAD_RESPONSE", "The model declined to answer this request.");
  }
  if (msg.stop_reason === "max_tokens") {
    throw new AiError("BAD_RESPONSE", "The answer was cut off before it finished. Try again with a larger token limit.");
  }
  const text = (msg.content as { type?: unknown; text?: unknown }[])
    .filter((b) => b.type === "text" && typeof b.text === "string")
    .map((b) => b.text as string)
    .join("");
  if (text === "") {
    throw new AiError("BAD_RESPONSE", "The API reply had no text.");
  }

  const used = typeof msg.model === "string" && msg.model !== "" ? msg.model : model;
  if (opts.saveReply === true) {
    const file: ReplyFile = { promptId, model: used, text };
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, `${replyKey(req)}.json`), JSON.stringify(file, null, 2) + "\n");
  }
  return { text, model: used, promptId, origin: "live" };
}
