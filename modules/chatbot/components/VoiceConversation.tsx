"use client";

import { useEffect, useRef, useState } from "react";
import { VoiceModeView } from "./VoiceModeView";
import { useChatbot } from "../hooks/useChatbot";

export function VoiceConversation({ close }: { close: () => void }) {
  const { send, isLoading, setError } = useChatbot();
  const [transcript, setTranscript] = useState("");
  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [muted, setMuted] = useState(false);
  const active = useRef(false);
  const waiting = useRef(false);
  const callbacks = useRef({ close, send, setError });
  useEffect(() => { callbacks.current = { close, send, setError }; });
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      window.speechSynthesis?.cancel();
    };
  }, []);

  useEffect(() => {
    if (muted || speaking || isLoading) return;
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    const mic = new Recognition();
    mic.interimResults = true;
    mic.lang = "en-IN";
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    function fail() {
      callbacks.current.setError("Microphone unavailable. Check permissions or type your question.");
      callbacks.current.close();
    }
    function start() {
      if (disposed || waiting.current) return;
      try { mic.start(); } catch { fail(); }
    }
    mic.onstart = () => setListening(true);
    mic.onerror = e => { if (e.error !== "no-speech" && e.error !== "aborted") fail(); };
    mic.onend = () => {
      setListening(false);
      if (!waiting.current) timer = setTimeout(start, 500);
    };
    mic.onresult = async event => {
      const result = event.results[event.resultIndex];
      const text = result[0].transcript.trim();
      setTranscript(text);
      if (!result.isFinal || !text || waiting.current) return;
      waiting.current = true;
      setListening(false);
      const answer = await callbacks.current.send(text);
      if (!active.current) return;
      if (!answer) return callbacks.current.close();
      const spoken = answer.replace(/<chart>[\s\S]*?<\/chart>/g, "").replace(/[#*_|`]/g, "").trim();
      const utterance = new SpeechSynthesisUtterance(spoken || "Chart ready in chat.");
      utterance.lang = "en-IN";
      utterance.onend = utterance.onerror = () => {
        waiting.current = false;
        setSpeaking(false);
        setTranscript("");
      };
      setSpeaking(true);
      window.speechSynthesis.speak(utterance);
    };
    start();
    return () => {
      disposed = true;
      clearTimeout(timer);
      mic.onstart = mic.onend = mic.onerror = mic.onresult = null;
      mic.abort();
      setListening(false);
    };
  }, [muted, speaking, isLoading]);

  return <VoiceModeView isListening={listening} isSpeaking={speaking} isThinking={isLoading}
    transcript={transcript} isMuted={muted} onToggleMute={() => setMuted(v => !v)} onClose={close} />;
}
