import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { sql } from "drizzle-orm";
import { AGENTS, aiReady } from "../ai/client";
import { db } from "../db";
import { stageInstructedDraft } from "./composer";

const LIMIT = 4;

const SYSTEM = `You are Kay, running an unattended tick. Nobody is here to answer you.
The user message is [tick:<trigger>]. Replies are already in the database.
For each creator listed, call create_draft once with an instruction: what the email must do, not the email itself. Do not write a subject or a body. Do not invent a fee or a term.
Do not draft anyone who is not listed. Silence is not a draft. Never send, approve, pay, or change a shipment.
End with one plain line: how many drafts are waiting.`;

type Candidate = { ci: string; name: string; handle: string; kind: "reply" | "reminder"; note: string };

/**
 * One unattended turn, the same shape as Kay's tick.
 * The agent may only call create_draft(creator, instruction). The composer writes the email.
 */
export async function runDraftAgent(opts: { campaignId?: string; trigger?: string } = {}): Promise<{ drafted: number; reply: string }> {
  if (!aiReady()) return { drafted: 0, reply: "Claude is not configured." };
  const replies = (await db.execute<{ ci: string; name: string; handle: string }>(opts.campaignId ? sql`
    select ci.id::text as ci, coalesce(nullif(i.name, ''), i.handle) as name, i.handle as handle
    from campaign_influencers ci
    join influencers i on i.id = ci.influencer_id
    join email_threads t on t.campaign_influencer_id = ci.id
    join lateral (
      select m.direction from email_messages m where m.thread_id = t.id order by m.received_at desc limit 1
    ) last_msg on true
    where last_msg.direction = 'inbound'
      and ci.campaign_id = ${opts.campaignId}::uuid
      and not exists (
        select 1 from outreach_drafts d where d.campaign_influencer_id = ci.id and d.status = 'pending_approval'
      )
    order by ci.updated_at desc
    limit ${LIMIT}
  ` : sql`
    select ci.id::text as ci, coalesce(nullif(i.name, ''), i.handle) as name, i.handle as handle
    from campaign_influencers ci
    join influencers i on i.id = ci.influencer_id
    join email_threads t on t.campaign_influencer_id = ci.id
    join lateral (
      select m.direction from email_messages m where m.thread_id = t.id order by m.received_at desc limit 1
    ) last_msg on true
    where last_msg.direction = 'inbound'
      and not exists (
        select 1 from outreach_drafts d where d.campaign_influencer_id = ci.id and d.status = 'pending_approval'
      )
    order by ci.updated_at desc
    limit ${LIMIT}
  `)).rows;
  const reminders = (await db.execute<{ ci: string; name: string; handle: string; note: string | null; kind: string }>(opts.campaignId ? sql`
    select r.campaign_influencer_id::text as ci, coalesce(nullif(i.name, ''), i.handle) as name, i.handle as handle, r.note, r.kind
    from creator_reminders r
    join campaign_influencers ci on ci.id = r.campaign_influencer_id
    join influencers i on i.id = ci.influencer_id
    where r.status = 'scheduled' and r.kind <> 'follow_up' and r.due_at <= now()
      and r.campaign_id = ${opts.campaignId}::uuid
      and not exists (
        select 1 from outreach_drafts d where d.campaign_influencer_id = r.campaign_influencer_id and d.status = 'pending_approval'
      )
    order by r.due_at
    limit ${LIMIT}
  ` : sql`
    select r.campaign_influencer_id::text as ci, coalesce(nullif(i.name, ''), i.handle) as name, i.handle as handle, r.note, r.kind
    from creator_reminders r
    join campaign_influencers ci on ci.id = r.campaign_influencer_id
    join influencers i on i.id = ci.influencer_id
    where r.status = 'scheduled' and r.kind <> 'follow_up' and r.due_at <= now()
      and not exists (
        select 1 from outreach_drafts d where d.campaign_influencer_id = r.campaign_influencer_id and d.status = 'pending_approval'
      )
    order by r.due_at
    limit ${LIMIT}
  `)).rows;
  const people: Candidate[] = [
    ...reminders.map((row) => ({ ci: row.ci, name: row.name, handle: row.handle, kind: "reminder" as const, note: row.note || row.kind })),
    ...replies.map((row) => ({ ci: row.ci, name: row.name, handle: row.handle, kind: "reply" as const, note: "They wrote last and no draft is waiting." })),
  ];
  const unique = [...new Map(people.map((person) => [person.ci, person])).values()].slice(0, LIMIT);
  if (!unique.length) return { drafted: 0, reply: "No drafts. Nothing was waiting." };
  const allowed = new Map(unique.map((person) => [person.ci, person]));
  let drafted = 0;
  let note = "";
  const client = new Anthropic({ maxRetries: 1, timeout: 120_000 });
  const messages: Anthropic.MessageParam[] = [{
    role: "user",
    content: `[tick:${opts.trigger ?? "schedule"}]\nCreators:\n${unique.map((person) => `- ${person.ci} ${person.name} (@${person.handle}): ${person.note}`).join("\n")}`,
  }];
  for (let step = 0; step < 3; step += 1) {
    const msg = await client.messages.create({
      model: AGENTS.kaya.model,
      max_tokens: 800,
      system: SYSTEM,
      tools: [{
        name: "create_draft",
        description: "Stage one email for approval. Pass who and what the email must do. Do not write the subject or the body.",
        input_schema: {
          type: "object",
          properties: {
            creator: { type: "string", description: "The campaign influencer id from the list." },
            instruction: { type: "string", description: "What this email must do. Not the email itself." },
          },
          required: ["creator", "instruction"],
        },
      }],
      messages,
    });
    const uses = msg.content.filter((block): block is Anthropic.ToolUseBlock => block.type === "tool_use" && block.name === "create_draft");
    if (!uses.length) break;
    messages.push({ role: "assistant", content: msg.content });
    const results: Anthropic.ToolResultBlockParam[] = [];
    for (const use of uses) {
      const input = use.input as { creator?: string; instruction?: string };
      const person = allowed.get(input.creator ?? "");
      const instruction = input.instruction?.trim() ?? "";
      let content: string;
      if (!person) content = "That creator is not on this tick.";
      else if (!instruction || /^(subject|body)\s*:/i.test(instruction)) content = "Pass an instruction, not a subject or a body.";
      else {
        const staged = await stageInstructedDraft(person.ci, instruction);
        if ("error" in staged) { note = staged.error; content = staged.error; }
        else { drafted += 1; content = `Staged ${staged.id}. It waits for approval. Nothing was sent.`; }
      }
      results.push({ type: "tool_result", tool_use_id: use.id, content });
    }
    messages.push({ role: "user", content: results });
  }
  return { drafted, reply: drafted ? `${drafted} waiting in Emails to review.` : note || "No drafts. Nothing was waiting." };
}
