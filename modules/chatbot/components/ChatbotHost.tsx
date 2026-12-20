"use client";

import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import { useChatbot } from "../hooks/useChatbot";

const ChatbotBoard = dynamic(() => import("./ChatbotBoard").then(m => m.ChatbotBoard), { ssr: false });

export function ChatbotHost() {
  const { isOpen } = useChatbot();
  const path = usePathname();
  return isOpen && path !== "/chatbot" && path !== "/dashboard/chart" ? <ChatbotBoard /> : null;
}
