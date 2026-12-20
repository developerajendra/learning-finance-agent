"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowUp, AudioLines, Maximize2, Minimize2, SquarePen, X } from "lucide-react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { z } from "zod";
import { MAX_MESSAGE, useChatbot } from "../hooks/useChatbot";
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
const icon = "grid h-9 w-9 shrink-0 place-items-center rounded-full text-muted hover:bg-tile hover:text-ink disabled:opacity-40";

export function ChatbotBoard({ page = false }: { page?: boolean }) {
  const { messages, input, setInput, error, setError, isLoading, clearMessages, send, closeChatbot } = useChatbot();
  const [expanded, setExpanded] = useState(false);
  const [voice, setVoice] = useState(false);
  const [canSpeak, setCanSpeak] = useState(false);
  const scroll = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const wide = page || expanded;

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
  useEffect(() => {
    function escape(e: KeyboardEvent) {
      if (e.key !== "Escape" || e.isComposing) return;
      if (voice) setVoice(false);
      else if (expanded) setExpanded(false);
      else if (!page) closeChatbot();
    }
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [voice, expanded, page, closeChatbot]);

  const layout = page ? "panel mx-auto h-[calc(100dvh-160px)] min-h-[400px] max-w-[860px]" :
    "dialog chat-in fixed z-50 " + (expanded ? "inset-0 !rounded-none md:inset-6 md:!rounded-dialog" :
      "inset-0 !rounded-none md:!rounded-dialog md:inset-auto md:bottom-[100px] md:right-7 md:h-[min(640px,calc(100dvh-120px))] md:w-[420px]");
  return <>
    {expanded && <div aria-hidden className="fixed inset-0 z-40 bg-black/30" onClick={() => setExpanded(false)} />}
    <section role={page ? "region" : "dialog"} aria-label="Finance assistant"
      className={layout + " flex min-w-0 flex-col overflow-hidden"}>
      {voice ? <VoiceConversation close={() => setVoice(false)} /> : <>
        <header className="flex items-center gap-1 border-b border-divider px-4 py-3">
          <h2 className="mr-auto text-base font-semibold">Finance assistant</h2>
          {!!messages.length && <button className={icon} title="New chat" aria-label="New chat" disabled={isLoading}
            onClick={() => { clearMessages(); field.current?.focus(); }}><SquarePen size={17} /></button>}
          {!page && <>
            <button className="hidden h-9 w-9 place-items-center rounded-full text-muted hover:bg-tile md:grid" title={expanded ? "Minimize" : "Expand"}
              aria-label={expanded ? "Minimize" : "Expand"} onClick={() => setExpanded(!expanded)}>
              {expanded ? <Minimize2 size={17} /> : <Maximize2 size={17} />}
            </button>
            <button className={icon} title="Close" aria-label="Close" onClick={closeChatbot}><X size={19} /></button>
          </>}
        </header>
        <div ref={scroll} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-5">
          <div className="mx-auto max-w-[740px] space-y-5">
            {!messages.length && <div className={wide ? "pt-[8%]" : "pt-2"}>
              <h3 className="text-xl font-semibold tracking-tight">Ask about your money</h3>
              <div className={"mt-4 grid gap-2 " + (wide ? "sm:grid-cols-2" : "")}>
                {prompts.map(prompt => <button key={prompt} className="rounded-xl bg-tile px-4 py-3 text-left text-sm hover:bg-accent-100 hover:text-accent-800"
                  onClick={() => { void send(prompt); }}
                  disabled={!!input.trim()}>{prompt}</button>)}
              </div>
            </div>}
            <div role="log" aria-label="Conversation" className="space-y-5">
              {messages.map(m => m.role === "user" ?
                <div key={m.id} className="ml-auto w-fit max-w-[88%] whitespace-pre-wrap rounded-2xl bg-tile px-4 py-2.5 text-sm [overflow-wrap:anywhere]">{m.content}</div> :
                <div key={m.id} className="min-w-0 text-sm [overflow-wrap:anywhere]"><Answer content={m.content} /></div>)}
              {isLoading && <p role="status" className="animate-pulse text-sm text-muted">Working on your answer…</p>}
            </div>
          </div>
        </div>
        <div className="border-t border-divider px-4 py-3">
          {error && <p role="alert" className="mx-auto mb-2 max-w-[740px] text-sm text-warn">{error}</p>}
          <form className="mx-auto flex max-w-[740px] items-end gap-2 rounded-2xl bg-tile p-2 focus-within:ring-1 focus-within:ring-accent"
            onSubmit={e => { e.preventDefault(); void send(input); }}>
            <textarea ref={field} rows={1} value={input} readOnly={isLoading} aria-label="Ask a finance question"
              onChange={e => { setInput(e.target.value); setError(""); }}
              onKeyDown={e => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void send(input);
                }
              }}
              placeholder="Ask a question…" className="min-h-9 min-w-0 flex-1 resize-none bg-transparent px-2 py-2 text-base leading-5 outline-none md:text-sm" />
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
