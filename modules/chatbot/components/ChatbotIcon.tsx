"use client";

import { usePathname } from "next/navigation";
import { Sparkles } from "lucide-react";
import { useChatbot } from "../hooks/useChatbot";
import { isBarePath } from "@/shared/components/publicPaths";

export function ChatbotIcon() {
  const { openChatbot, isOpen } = useChatbot();
  const path = usePathname();
  if (isOpen || path === "/chatbot" || path === "/dashboard/chart" || isBarePath(path)) return null;
  return <button onClick={openChatbot} title="Ask about your money" aria-label="Open finance assistant"
    className="ai-fab fixed bottom-[104px] right-4 z-40 md:bottom-7 md:right-7">
    <Sparkles size={23} />
  </button>;
}
