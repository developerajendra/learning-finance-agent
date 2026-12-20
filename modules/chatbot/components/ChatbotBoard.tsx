"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowUp, AudioLines, Maximize2, Minimize2, Minus } from "lucide-react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { z } from "zod";
import { MAX_MESSAGE, useChatbot } from "../hooks/useChatbot";
import { ChatLogo } from "./ChatLogo";
import { ChatChart } from "./ChatChart";
import { VoiceConversation } from "./VoiceConversation";

const chart = z.object({
  type: z.enum(["pie", "bar", "line"]),
  title: z.string().optional(),
  data: z.array(z.object({ name: z.string(), value: z.number().finite() })).min(1).max(240),
});

function Answer({ content }: { content: string }) {
  return <>{content.split(/<chart>([\s\S]*?)<\/chart>/gi).map((part, index) => {
    if (index % 2) {
      try {
        return <ChatChart key={index} chartData={chart.parse(JSON.parse(part))} />;
      } catch {
        return <p key={index} className="text-sm text-muted">Chart unavailable. Ask for a table instead.</p>;
      }
    }
    return <ReactMarkdown key={index} remarkPlugins={[remarkGfm]} className="prose prose-sm max-w-none text-ink"
      components={{
        img: () => null,
        table: ({ children }) => <div className="overflow-x-auto"><table className="w-full tabular-nums">{children}</table></div>,
        a: ({ href, children }) => <a className="underline" href={href} rel="noopener noreferrer">{children}</a>,
      }}>{part}</ReactMarkdown>;
  })}</>;
}

const prompts = [
  "What’s my net worth?",
  "How has my net worth changed since last month?",
  "How much will I owe on my loans in a year?",
  "Project my EPF in five years.",
];
function suggestions(question: string) {
  if (/\b(loans?|emi|debt|repayments?)\b/i.test(question)) return [
    ["EMI split", "Show my monthly EMI for each loan."],
    ["1Y interest", "How much interest will I pay on each loan over the next 12 months?"],
    ["Payoff dates", "When will each loan be paid off at the current EMI?"],
  ];
  if (/\b(epf|provident fund|pension)\b/i.test(question)) return [
    ["By employer", "Break down my EPF balance by employer, with pension separate."],
    ["1Y growth", "Show EPF contributions and interest over the next year."],
    ["10Y outlook", "Compare my EPF projections in 10 years across all three scenarios."],
  ];
  if (/net\s*worth|assets?|allocation/i.test(question)) return [
    ["Liquid assets", "What is the breakdown of my liquid assets?"],
    ["1Y outlook", "Show my expected net worth in one year."],
    ["Data health", "Which portfolio balances are out of date?"],
  ];
  return [
    ["Allocation", "How are my assets allocated across categories?"],
    ["Cash flow", "Show my projected cash flow for the next month."],
    ["Investments", "Group my investments by purpose and show their current values."],
  ];
}

const icon = "grid h-9 w-9 shrink-0 place-items-center rounded-full text-muted hover:bg-tile hover:text-ink disabled:opacity-40";

export function ChatbotBoard({ page = false }: { page?: boolean }) {
  const { messages, input, setInput, error, setError, isLoading, send, closeChatbot } = useChatbot();
  const [expanded, setExpanded] = useState(false);
  const [closing, setClosing] = useState(false);
  const [voice, setVoice] = useState(false);
  const [canSpeak, setCanSpeak] = useState(false);
  const scroll = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const wide = page || expanded;
  const followUps = messages.at(-1)?.followUps;
  const lastQuestion = messages.at(-2)?.content ?? "";

  useEffect(() => {
    setCanSpeak(!!((window.SpeechRecognition || window.webkitSpeechRecognition) && window.speechSynthesis));
    if (!page && window.matchMedia("(pointer:fine)").matches) field.current?.focus();
  }, [page]);
  useEffect(() => {
    const el = scroll.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, voice, error]);
  useEffect(() => {
    const el = field.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = Math.min(el.scrollHeight, 144) + "px";
  }, [input, voice]);
  function dismiss() {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) closeChatbot();
    else setClosing(true);
  }
  useEffect(() => {
    if (!closing) return;
    const timer = window.setTimeout(closeChatbot, 190);
    return () => window.clearTimeout(timer);
  }, [closing, closeChatbot]);
  useEffect(() => {
    function escape(e: KeyboardEvent) {
      if (e.key !== "Escape" || e.isComposing) return;
      if (voice) setVoice(false);
      else if (expanded) setExpanded(false);
      else if (!page) setClosing(true);
    }
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [voice, expanded, page, closeChatbot]);

  const layout = page ? "panel msg-in mx-auto h-[calc(100dvh-160px)] min-h-[400px] max-w-[860px]" :
    "dialog chat-window fixed inset-0 z-[61] !rounded-none md:inset-auto md:!rounded-dialog " +
    (closing ? "chat-out " : "chat-in ") +
    (expanded ? "md:bottom-6 md:right-6 md:h-[calc(100dvh-48px)] md:w-[calc(100vw-48px)]" :
      "md:bottom-[84px] md:right-7 md:h-[min(640px,calc(100dvh-104px))] md:w-[420px]");
  return <>
    {!page && <div aria-hidden className={"fixed inset-0 z-[60] transition-colors " +
      (expanded && !closing ? "bg-black/30" : "bg-transparent")} onClick={dismiss} />}
    <section role={page ? "region" : "dialog"} aria-label="Finance assistant"
      className={layout + " flex min-w-0 flex-col overflow-hidden"}>
      {voice ? <VoiceConversation close={() => setVoice(false)} /> : <>
        <header className="flex items-center gap-1 border-b border-divider px-4 py-3">
          <span className="mr-1.5 grid h-7 w-7 shrink-0 place-items-center rounded-full bg-accent text-white"><ChatLogo size={17} /></span>
          <h2 className="mr-auto text-sm font-semibold sm:text-base">Finance assistant</h2>
          {!page && <>
            <button className="hidden h-9 w-9 place-items-center rounded-full text-muted hover:bg-tile md:grid" title={expanded ? "Restore window" : "Full screen"}
              aria-label={expanded ? "Restore window" : "Full screen"} onClick={() => setExpanded(!expanded)}>
              {expanded ? <Minimize2 size={17} /> : <Maximize2 size={17} />}
            </button>
            <button className={icon} title="Minimize" aria-label="Minimize" onClick={dismiss}><Minus size={18} /></button>
          </>}
        </header>
        <div ref={scroll} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-5">
          <div className="mx-auto max-w-[740px] space-y-5">
            {!messages.length && <div className={wide ? "pt-[8%]" : "pt-2"}>
              <h3 className="text-xl font-semibold tracking-tight">Ask about your money</h3>
              <div className={"mt-4 grid gap-2 " + (wide ? "sm:grid-cols-2" : "")}>
                {prompts.map(prompt => <button key={prompt} className="msg-in rounded-xl bg-tile px-4 py-3 text-left text-sm transition-colors hover:bg-accent-100 hover:text-accent-800"
                  onClick={() => { void send(prompt); }}
                  disabled={!!input.trim()}>{prompt}</button>)}
              </div>
            </div>}
            <div role="log" aria-label="Conversation" className="space-y-5">
              {messages.map(m => m.role === "user" ?
                <div key={m.id} className="msg-in ml-auto w-fit max-w-[88%] whitespace-pre-wrap rounded-2xl bg-tile px-4 py-2.5 text-sm [overflow-wrap:anywhere]">{m.content}</div> :
                <div key={m.id} className="msg-in min-w-0 text-sm [overflow-wrap:anywhere]"><Answer content={m.content} />
                </div>)}
              {isLoading && <div role="status" className="msg-in flex h-8 items-center gap-1.5 text-muted">
                <span className="sr-only">Working on your answer…</span>
                {[0, 1, 2].map(i => <span key={i} className="chat-dot h-1.5 w-1.5 rounded-full bg-current"
                  style={{ animationDelay: i * 140 + "ms" }} />)}
              </div>}
            </div>
          </div>
        </div>
        <div className="msg-in border-t border-divider px-4 py-3">
          {!isLoading && !input.trim() && !error && (
            <div role="group" aria-label="Suggested questions" className="msg-in mx-auto mb-2 flex max-w-[740px] flex-wrap gap-1.5">
              {(followUps?.map(label => [label, label]) ?? suggestions(lastQuestion)).map(([label, question]) => (
                <button key={label} type="button" title={question} aria-label={label === question ? label : label + ". " + question}
                  className="rounded-full border border-divider px-2.5 py-1.5 text-xs font-medium text-muted transition-colors hover:bg-tile hover:text-ink"
                  onClick={() => { void send(question); field.current?.focus(); }}>
                  {label}
                </button>
              ))}
            </div>
          )}
          {error && <p role="alert" className="mx-auto mb-2 max-w-[740px] text-sm text-warn">{error}</p>}
          <form className="mx-auto flex max-w-[740px] items-end gap-2 rounded-2xl bg-tile p-2"
            onSubmit={e => { e.preventDefault(); void send(input); }}>
            <textarea ref={field} rows={1} value={input} readOnly={isLoading} aria-label="Ask a finance question"
              onChange={e => { setInput(e.target.value); setError(""); }}
              onKeyDown={e => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void send(input);
                }
              }}
              placeholder="Ask a question…" className="chat-composer min-h-9 min-w-0 flex-1 resize-none bg-transparent px-2 py-2 text-base leading-5 outline-none md:text-sm" />
            {canSpeak && !input.trim() && !isLoading ?
              <button type="button" className={icon} title="Voice mode" aria-label="Start voice mode"
                onClick={() => { setError(""); setVoice(true); }}><AudioLines size={19} /></button> :
              <button type="submit" disabled={isLoading || !input.trim() || input.trim().length > MAX_MESSAGE}
                className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-accent text-white disabled:opacity-40" aria-label="Send">
                <ArrowUp size={18} />
              </button>}
          </form>
          {input.length > MAX_MESSAGE && <p role="alert" className="text-sm text-warn">Shorten your question by {input.length - MAX_MESSAGE} characters.</p>}
        </div>
      </>}
    </section>
  </>;
}
