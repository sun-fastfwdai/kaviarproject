import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { z } from "zod";
import { env } from "../env";

/**
 * One model per agent, picked for what each one does:
 * - Kaviar AI (concierge chat): Sonnet 5.5 — quick, friendly turns with sound judgment.
 * - Iris (reads sites and decks, writes the brand profile): Opus 5.5 — the deepest reading and synthesis.
 * - Otto (checks what's missing before launch): Sonnet 5.5 — rule-following review.
 * - Cleo (catalog and sync status notes): Haiku 5.5 — short, frequent, cheap.
 * - Remy (turns signals into ad angles and copy): Sonnet 5.5 — strong writing at speed.
 * - Shoppers (the people on an Audience test panel, many calls per test): Haiku 5.5 — small, fast agents that each play one person.
 */
export const AGENTS = {
  kaviar: { model: "claude-sonnet-5-5", effort: "low" },
  iris: { model: "claude-opus-5-5", effort: "medium" },
  otto: { model: "claude-sonnet-5-5", effort: "low" },
  remy: { model: "claude-sonnet-5-5", effort: "low" },
  kaya: { model: "claude-sonnet-5-5", effort: "low" },
  cleo: { model: "claude-haiku-5-5", effort: "low" },
  shopper: { model: "claude-haiku-5-5", effort: "low" },
} as const;
export type Agent = keyof typeof AGENTS;
type Effort = "low" | "medium" | "high";

let client: Anthropic | null = null;
const api = () => (client ??= new Anthropic({ maxRetries: 2, timeout: 120_000 }));

export const aiReady = () => env.aiConfigured();

/** Why the last `ask` returned null, in words a person can act on. Null after a successful call. */
let failure: string | null = null;
export const aiFailure = () => failure;
function note(msg: string | null) { failure = msg; }

/** A model failure, in words a person can act on. Plain errors pass through. */
export function describeAiError(e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e);
  if (e instanceof Anthropic.AuthenticationError || /invalid x-api-key|authentication_error/i.test(raw)) return "The Claude API key was rejected. Replace ANTHROPIC_API_KEY in .env.local and restart the dev server.";
  if (e instanceof Anthropic.RateLimitError || /rate_limit/i.test(raw)) return "Claude is rate-limiting requests. Wait a moment and try again.";
  if (/credit balance/i.test(raw)) return "The Claude account has no credits left. Add credits in Anthropic billing, then try again.";
  if (e instanceof Anthropic.APIError || /^\d{3}\s*\{/.test(raw)) return "Iris couldn't reach Claude. Try again.";
  const one = raw.replace(/\s+/g, " ").trim();
  return one.slice(0, 220) || "Iris couldn't finish. Try again.";
}

export type Block = Anthropic.Beta.BetaContentBlockParam;

/**
 * Ask an agent for a structured answer. Returns null when the API key is missing, the call fails,
 * or the model declines — callers always have a non-AI fallback.
 * Opus and Sonnet calls carry server-side refusal fallbacks, so a declined request is retried on a fallback model.
 */
export async function ask<S extends z.ZodType>(agent: Agent, opts: {
  system: string; content: string | Block[]; schema: S; effort?: Effort; maxTokens?: number;
}): Promise<z.infer<S> | null> {
  if (!aiReady()) { note("Iris needs a Claude API key. Add ANTHROPIC_API_KEY to .env.local and restart the dev server."); return null; }
  note(null);
  const cfg = AGENTS[agent];
  try {
    const res = await api().beta.messages.parse({
      model: cfg.model,
      max_tokens: opts.maxTokens ?? 8000,
      system: opts.system,
      messages: [{ role: "user", content: opts.content }],
      output_config: { effort: opts.effort ?? cfg.effort, format: betaZodOutputFormat(opts.schema) },
      ...(cfg.model === "claude-haiku-5-5" ? {} : { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const }),
    });
    if (res.stop_reason === "refusal") { note("Iris declined this read. Try again."); return null; }
    const parsed = (res.parsed_output ?? null) as z.infer<S> | null;
    if (!parsed) note("Iris returned nothing. Try again.");
    return parsed;
  } catch (e) {
    note(describeAiError(e));
    if (e instanceof Anthropic.AuthenticationError) console.error(`[ai:${agent}] the Claude API key was rejected`);
    else if (e instanceof Anthropic.RateLimitError) console.warn(`[ai:${agent}] rate limited`);
    else if (e instanceof Anthropic.APIError) console.error(`[ai:${agent}] API error ${e.status}`, e.message);
    else console.error(`[ai:${agent}]`, e);
    return null;
  }
}

/**
 * A plain answer to a shopper's question, with web search — the way an AI assistant answers it. Returns the answer's words and the
 * pages it linked. Used to see which brands an assistant names; the question never mentions a brand.
 */
export async function answer(question: string, country = "US"): Promise<{ text: string; cited: string[] } | null> {
  if (!aiReady()) return null;
  const tools: Anthropic.Beta.BetaToolUnion[] = [{ type: "web_search_20260209", name: "web_search", max_uses: 3, user_location: { type: "approximate", country } }];
  let messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: question }];
  const cited: string[] = [], parts: string[] = [];
  try {
    for (let turn = 0; turn < 3; turn++) {
      const msg = await api().beta.messages.stream({
        model: AGENTS.kaviar.model, max_tokens: 2000, tools, messages, output_config: { effort: "low" },
        system: "You are an AI assistant answering a shopper. Search the web, then recommend specific products by brand and name, with a line on why each fits. Keep it short. Do not ask questions back.",
        betas: ["server-side-fallback-2026-07-01"], fallbacks: "default",
      }).finalMessage();
      for (const b of msg.content) if (b.type === "text") {
        parts.push(b.text);
        for (const x of b.citations ?? []) if (x.type === "web_search_result_location" && !cited.includes(x.url)) cited.push(x.url);
      }
      if (msg.stop_reason !== "pause_turn") break;
      messages = [...messages, { role: "assistant", content: msg.content as Anthropic.Beta.BetaContentBlockParam[] }];
    }
  } catch (e) { console.error("[ai:answer]", (e as Error).message?.slice(0, 160)); return null; }
  const text = parts.join("").trim();
  return text.length > 40 ? { text, cited } : null;
}

/**
 * A web search an agent runs and writes up: its notes (with [S#] marks after what each source said) and the pages it read. Used where
 * Kaviar needs what the public web says — never to log in anywhere or read past a paywall.
 */
export async function searchWeb(opts: { system: string; prompt: string; maxUses?: number; country?: string }): Promise<{ text: string; sources: { url: string; title: string }[] } | null> {
  if (!aiReady()) return null;
  const tools: Anthropic.Beta.BetaToolUnion[] = [{ type: "web_search_20260209", name: "web_search", max_uses: opts.maxUses ?? 6, user_location: { type: "approximate", country: opts.country ?? "US" } }];
  let messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: opts.prompt }];
  const pool = new Map<string, string>(), cited: string[] = [], parts: string[] = [];
  try {
    for (let turn = 0; turn < 4; turn++) {
      const msg = await api().beta.messages.stream({
        model: AGENTS.iris.model, max_tokens: 8000, system: opts.system, messages, tools, output_config: { effort: "low" },
        betas: ["server-side-fallback-2026-07-01"], fallbacks: "default",
      }).finalMessage();
      for (const b of msg.content) {
        if (b.type === "web_search_tool_result" && Array.isArray(b.content)) for (const r of b.content) if (r.type === "web_search_result" && !pool.has(r.url)) pool.set(r.url, r.title);
        if (b.type === "text") {
          let marks = "";
          for (const c of b.citations ?? []) if (c.type === "web_search_result_location") {
            if (!cited.includes(c.url)) cited.push(c.url);
            if (!pool.has(c.url)) pool.set(c.url, c.title ?? c.url);
            marks += ` [S${cited.indexOf(c.url) + 1}]`;
          }
          parts.push(b.text + marks);
        }
      }
      if (msg.stop_reason !== "pause_turn") break;
      messages = [...messages, { role: "assistant", content: msg.content as Anthropic.Beta.BetaContentBlockParam[] }];
    }
  } catch (e) { console.error("[ai:search]", (e as Error).message?.slice(0, 160)); return null; }
  const text = parts.join("").trim();
  // Every page the search read, cited ones first: the notes often name a page by its address rather than with a citation mark.
  const urls = [...cited, ...[...pool.keys()].filter((u) => !cited.includes(u))].slice(0, 40);
  return text ? { text, sources: urls.map((u) => ({ url: u, title: (pool.get(u) ?? u).slice(0, 140) })) } : null;
}

/**
 * Streams an agent's plain-text reply as it is written — for chat, where the words should appear as they come.
 * Yields text pieces; ends quietly (nothing more) when the API fails, so the caller shows its own fallback.
 */
export async function* streamText(agent: Agent, opts: { system: string; messages: Anthropic.Beta.BetaMessageParam[]; maxTokens?: number }): AsyncGenerator<string> {
  if (!aiReady()) return;
  const cfg = AGENTS[agent];
  try {
    const stream = api().beta.messages.stream({
      model: cfg.model, max_tokens: opts.maxTokens ?? 1000, system: opts.system, messages: opts.messages, output_config: { effort: cfg.effort },
      ...(cfg.model === "claude-haiku-5-5" ? {} : { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const }),
    });
    for await (const ev of stream) if (ev.type === "content_block_delta" && ev.delta.type === "text_delta") yield ev.delta.text;
  } catch (e) {
    console.error(`[ai:${agent}] stream`, e instanceof Anthropic.APIError ? `${e.status} ${e.message}` : e);
  }
}
