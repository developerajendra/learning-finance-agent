"use client";

import { createContext, useContext, useRef, useState, ReactNode } from "react";
import { useSession } from "next-auth/react";
import { useQueryClient } from "@tanstack/react-query";
import type { ChatMessage } from "@/shared/types";

export const MAX_MESSAGE = 4000;

function useConversation() {
  const client = useQueryClient();
  const [isOpen, setOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [error, setError] = useState("");
  const [isLoading, setLoading] = useState(false);
  const busy = useRef(false);
  const conversation = useRef<string | null>(null);

  function clearMessages() {
    if (busy.current) return;
    conversation.current = null;
    setMessages([]);
    setInput("");
    setError("");
  }

  async function send(raw: string) {
    const message = raw.trim();
    if (busy.current || !message) return;
    if (message.length > MAX_MESSAGE) {
      setError("Please shorten your question to 4,000 characters.");
      return;
    }
    busy.current = true;
    setLoading(true);
    setError("");
    setInput("");
    const question: ChatMessage = { id: crypto.randomUUID(), role: "user", content: message, timestamp: new Date() };
    setMessages(prev => [...prev, question]);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 60000);
    try {
      const res = await fetch("/api/chat", {
        method: "POST", headers: { "Content-Type": "application/json" }, signal: controller.signal,
        body: JSON.stringify({ conversationId: conversation.current, message }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || typeof data?.response !== "string" || !data.response.trim()) {
        const reason = res.status === 401 ? "Sign in again to continue." :
          res.status === 429 ? "Too many requests. Please wait a moment." :
          res.status === 503 ? "The assistant is unavailable. Check the AI provider settings." :
          "No reply received. Check for saved changes before sending again.";
        throw new Error(reason);
      }
      conversation.current = data.conversationId;
      const answer: ChatMessage = { id: crypto.randomUUID(), role: "assistant", content: data.response, timestamp: new Date() };
      setMessages(prev => [...prev, answer]);
      if (data.actions?.some((a: { status: string }) => a.status === "saved")) {
        void client.invalidateQueries();
      }
      return answer.content;
    } catch (e) {
      setMessages(prev => prev.filter(m => m !== question));
      setInput(message);
      setError(controller.signal.aborted ? "The request timed out. Check for saved changes before sending again." :
        e instanceof Error && !(e instanceof TypeError) ? e.message : "Connection interrupted. Check for saved changes before sending again.");
    } finally {
      clearTimeout(timer);
      busy.current = false;
      setLoading(false);
    }
  }

  return { isOpen, openChatbot: () => setOpen(true), closeChatbot: () => setOpen(false),
    messages, input, setInput, error, setError, isLoading, clearMessages, send };
}

const ChatbotContext = createContext<ReturnType<typeof useConversation> | undefined>(undefined);

function Conversation({ children }: { children: ReactNode }) {
  const chat = useConversation();
  return <ChatbotContext.Provider value={chat}>{children}</ChatbotContext.Provider>;
}

export function ChatbotProvider({ children }: { children: ReactNode }) {
  const { data } = useSession();
  return <Conversation key={data?.user?.email ?? "signed-out"}>{children}</Conversation>;
}

export function useChatbot() {
  const context = useContext(ChatbotContext);
  if (!context) throw new Error("useChatbot must be used within a ChatbotProvider");
  return context;
}
