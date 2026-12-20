import "server-only";
import { netWorthAnswer, netWorthIntent } from "./netWorth";
import type { LLMProvider, ProviderMessage, ToolCall, ToolResult } from "@/server/ai/contracts";
import { getProvider } from "@/server/ai/providers";
import {
  appendExchange,
  bumpClarificationAttempt,
  closeClarification,
  getOpenClarification,
  getOrCreateConversation,
  openClarification,
  recentMessages,
  type Channel,
  type Clarification,
} from "@/server/ai/conversations/store";
import { FINANCE_TOOLS, WRITE_TOOLS, executeTool, type ToolContext } from "@/server/ai/tools/financeTools";
import { buildSystemPrompt, type ChatContext } from "./prompts";
import { dashboardReader } from "../tools/dashboardReads";
import { routeQuestion } from "./intent";
import { monthKey } from "@/shared/utils/epfPlan";
import { listSubscriptions } from "@/server/finance/subscriptions/service";
import { getBudget } from "@/server/finance/budget/service";
/**
 * The single conversational entry point for web chat and WhatsApp.
 *
 * Responsibilities: load user-scoped history and any pending clarification,
 * let the model interpret the message, validate and execute requested tools
 * as the authenticated user, persist the exchange, and return the reply.
 * Financial writes happen only inside finance services; the model cannot pick
 * the acting user or bypass validation.
 */

export interface OrchestratorInput {
  userId: string;
  channel: Channel;
  message: string;
  conversationId?: string | null;
  /** Source-specific identity of the inbound message (WhatsApp message id). */
  sourceRef?: string;
}

export interface ActionRecord {
  tool: string;
  status: "saved" | "clarification" | "error" | "cancelled";
  recordType?: string;
  recordId?: string;
  created?: boolean;
}

export interface OrchestratorOutput {
  followUps?: string[];
  conversationId: string;
  reply: string;
  actions: ActionRecord[];
  provider: { id: string; model: string };
}

export interface OrchestratorDeps {
  provider?: LLMProvider;
  now?: () => Date;
}

const MAX_TOOL_ROUNDS = 3;
const CANCEL_PATTERN = /^\s*(cancel|stop|never ?mind|forget it|abort)\s*[.!]*\s*$/i;

async function loadChatContext(
  ctx: ToolContext & { dashboard: ReturnType<typeof dashboardReader> },
  now: Date,
  route: ReturnType<typeof routeQuestion>,
): Promise<ChatContext> {
  const month = monthKey(now);
  const verified = await Promise.all([...route.reads].map(async ([name, args]) => {
    const result = await ctx.dashboard.query(name, args);
    return result.kind === "error" ? result.content : name + " " + result.content;
  }));
  const context: ChatContext = { verified };
  if (route.transactions) {
    const selected = route.transactionMonth;
    const range = selected ? { from: selected + "-01", to: selected + "-" + new Date(Number(selected.slice(0, 4)), Number(selected.slice(5)), 0).getDate() } : {};
    try {
      const result = await executeTool("get_transaction_summary", range, ctx);
      verified.push(result.kind === "result" ? "get_transaction_summary " + result.content : "Transactions unavailable.");
    } catch { verified.push("Transactions unavailable."); }
  }
  if (route.budget) {
    try { context.budget = { month, ...await getBudget(ctx.userId, month) }; }
    catch { verified.push("Budget unavailable."); }
  }
  if (route.subscriptions) {
    try { context.subscriptions = await listSubscriptions(ctx.userId); }
    catch { verified.push("Subscriptions unavailable."); }
  }
  return context;
}

function maskAccounts(text: string) {
  return text.replace(/\b(account|a\/c|acct|folio)(?:\s*(?:number|no\.?|#))?\s*[:=-]?\s*([0-9][0-9 -]{5,}[0-9])/gi,
    (_, label, digits) => label + " ****" + digits.slice(-4));
}

/** Parse the legacy `<action>{json}</action>` protocol used by text-only providers. */
export function parseLegacyActions(text: string): { cleaned: string; calls: ToolCall[] } {
  const calls: ToolCall[] = [];
  const re = /<action>([\s\S]*?)<\/action>/g;
  let match: RegExpExecArray | null;
  let i = 0;
  while ((match = re.exec(text))) {
    try {
      const parsed = JSON.parse(match[1]) as { type?: string; data?: Record<string, unknown> };
      if (!parsed.type) continue;
      const input: Record<string, unknown> = { ...(parsed.data ?? {}) };
      if (parsed.type === "create_investment" && "type" in input) {
        input.investmentType = input.type;
        delete input.type;
      }
      calls.push({ id: `legacy-${i++}`, name: parsed.type, input });
    } catch {
      // Malformed action JSON is ignored; nothing is written.
    }
  }
  return { cleaned: text.replace(re, "").trim(), calls };
}

export async function handleMessage(input: OrchestratorInput, deps: OrchestratorDeps = {}): Promise<OrchestratorOutput> {
  const now = deps.now?.() ?? new Date();
  const today = now.toLocaleDateString("sv-SE", { timeZone: "Asia/Kolkata" });
  let source = { id: "local", model: "cancel" };
  const conversationId = await getOrCreateConversation(input.userId, input.channel, input.conversationId, now);
  const actions: ActionRecord[] = [];
  const confirmations: string[] = [];

  let clarification: Clarification | null = await getOpenClarification(conversationId, input.userId, now);

  const finish = async (reply: string): Promise<OrchestratorOutput> => {
    await appendExchange(conversationId, input.userId, input.message, reply, {
      provider: source.id,
      model: source.model,
      actions,
      ...(input.sourceRef ? { sourceRef: input.sourceRef } : {}),
    }, now);
    return { conversationId, reply, actions, provider: source };
  };

  // Deterministic cancel: never needs the model.
  if (clarification && CANCEL_PATTERN.test(input.message)) {
    await closeClarification(clarification.id, "cancelled");
    actions.push({ tool: clarification.action, status: "cancelled" });
    return finish("Okay, I've cancelled that. Nothing was saved.");
  }

  const intent = netWorthIntent(input.message);
  if (intent) {
    source = { id: "dashboard", model: "net-worth" };
    const answer = await netWorthAnswer(input.userId, now, input.channel === "whatsapp", intent);
    return { ...await finish(maskAccounts(answer.reply)), followUps: answer.followUps };
  }

  const provider = deps.provider ?? getProvider("chat");
  source = { id: provider.id, model: provider.model };
  const history = await recentMessages(conversationId, input.userId);
  const route = routeQuestion(input.message, history.filter(m => m.role === "user").reverse().map(m => m.content), now);
  const toolCtx = { userId: input.userId, channel: input.channel, sourceRef: input.sourceRef, today,
    dashboard: dashboardReader(input.userId, now) };
  const context = await loadChatContext(toolCtx, now, route);
  if (!clarification && !context.budget && !context.subscriptions && context.verified?.length &&
      context.verified.every(line => /^\w+ unavailable\./.test(line)) &&
      !/\b(add|create|record|update|change|save|paid|spent|lent|gave|received|log)\b/i.test(input.message)) {
    return finish("I couldn’t verify the requested financial data. Please check your saved records and try again.");
  }
  let system = buildSystemPrompt({
    context,
    channel: input.channel,
    supportsTools: provider.supportsTools,
    today,
    clarification,
  });
  const messages: ProviderMessage[] = [
    ...history.map((m): ProviderMessage => ({ role: m.role, content: maskAccounts(m.content) })),
    { role: "user", content: maskAccounts(input.message) },
  ];

  const writeCounters = new Map<string, number>();

  let finalText = "";
  let usedTool = false;

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    const response = await provider.generate({
      system: maskAccounts(system),
      messages,
      tools: provider.supportsTools ? FINANCE_TOOLS : undefined,
    });

    let calls = response.toolCalls;
    let text = response.text;
    if (!provider.supportsTools) {
      const legacy = parseLegacyActions(text);
      calls = legacy.calls;
      text = legacy.cleaned;
    }

    if (calls.length === 0) {
      finalText = text;
      break;
    }
    usedTool = true;

    const results: ToolResult[] = [];
    for (const call of calls) {
      if (call.name === "cancel_pending_action") {
        if (clarification) {
          await closeClarification(clarification.id, "cancelled");
          actions.push({ tool: clarification.action, status: "cancelled" });
          clarification = null;
        }
        results.push({ toolCallId: call.id, name: call.name, content: JSON.stringify({ cancelled: true }) });
        continue;
      }

      // Fields gathered by an open clarification for the same action are merged in.
      const collected = clarification && clarification.action === call.name ? clarification.collectedFields : undefined;
      const writeIndex = writeCounters.get(call.name) ?? 0;
      if (WRITE_TOOLS.has(call.name)) writeCounters.set(call.name, writeIndex + 1);

      const outcome = await executeTool(call.name, call.input, toolCtx, { collected, writeIndex });

      if (outcome.kind === "clarify") {
        // Ask deterministically; the question is grounded in validation, not model text.
        await openClarification(conversationId, input.userId, outcome.action, outcome.collected, outcome.missing, now);
        actions.push({ tool: call.name, status: "clarification" });
        const prefix = confirmations.length ? `${confirmations.join("\n")}\n\n` : "";
        return finish(`${prefix}${outcome.question}`);
      }

      if (outcome.kind === "error") {
        actions.push({ tool: call.name, status: "error" });
        results.push({ toolCallId: call.id, name: call.name, content: maskAccounts(outcome.content), isError: true });
        continue;
      }

      if (outcome.record) {
        toolCtx.dashboard.invalidate();
        system = buildSystemPrompt({ context: { verified: ["Data changed. Request fresh reports before quoting balances."] },
          channel: input.channel, supportsTools: provider.supportsTools, today, clarification: null });
        actions.push({
          tool: call.name,
          status: "saved",
          recordType: outcome.record.type,
          recordId: outcome.record.id,
          created: outcome.record.created,
        });
        if (clarification && clarification.action === call.name) {
          await closeClarification(clarification.id, "resolved");
          clarification = null;
        }
      }
      if (outcome.confirmation) confirmations.push(outcome.confirmation);
      results.push({ toolCallId: call.id, name: call.name, content: maskAccounts(outcome.content) });
    }

    if (!provider.supportsTools) {
      // Text-only providers get no second pass; their text already answers.
      finalText = text;
      if (results.some((r) => r.isError)) {
        finalText += `\n\n${results.filter((r) => r.isError).map((r) => r.content).join("\n")}`;
      }
      break;
    }

    messages.push({ role: "assistant", content: text, toolCalls: calls });
    messages.push({ role: "tool", results });
    finalText = text;
  }

  // A clarification left open while the user talked about something else
  // counts as an attempt; after a few it expires.
  if (clarification && !usedTool) await bumpClarificationAttempt(clarification.id, clarification.attempts);

  // Confirmations are generated from committed records, never from model text.
  const confirmationBlock = confirmations.length ? `\n\n${confirmations.map((c) => `✅ ${c}`).join("\n")}` : "";
  const reply = (finalText.trim() || (confirmations.length ? "Done." : "Sorry, I couldn't work that out. Could you rephrase?")) + confirmationBlock;
  return finish(reply.trim());
}
