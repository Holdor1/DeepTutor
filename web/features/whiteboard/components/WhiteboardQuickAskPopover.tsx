"use client";

import { ArrowUpRight, Loader2, Scan, Send, Sparkles, X } from "lucide-react";
import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { apiFetch, apiUrl } from "@/lib/api";

interface QuickAskTurn {
  role: "user" | "assistant";
  content: string;
}

export interface FramedQuickAskRegion {
  elementIds: string[];
  elementSummaries: string[];
  codeRefs: string[];
  bbox: [number, number, number, number];
  anchorScreen: { x: number; y: number };
}

interface WhiteboardQuickAskPopoverProps {
  region: FramedQuickAskRegion;
  boardTitle: string;
  narrationContext: string;
  onClose: () => void;
  onEscalateToMainBoard: (question: string) => void;
}

/**
 * Sitor Article §3: "框住白板上的任意细节，截图快问"
 * Lightweight side-channel popover that answers focused questions about a framed
 * whiteboard region WITHOUT polluting the main chat thread or disturbing the board.
 */
export default function WhiteboardQuickAskPopover({
  region,
  boardTitle,
  narrationContext,
  onClose,
  onEscalateToMainBoard,
}: WhiteboardQuickAskPopoverProps) {
  const { t, i18n } = useTranslation();
  const [turns, setTurns] = useState<QuickAskTurn[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);

  const askSideChannel = async (questionText: string) => {
    const clean = questionText.trim();
    if (!clean || loading) return;
    const nextHistory: QuickAskTurn[] = [...turns, { role: "user", content: clean }];
    setTurns(nextHistory);
    setInput("");
    setLoading(true);
    try {
      const res = await apiFetch(apiUrl("/api/whiteboard/quick-ask"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question: clean,
          board_title: boardTitle,
          element_summaries: region.elementSummaries,
          narration_context: narrationContext,
          history: turns.slice(-6),
          language: i18n.language || "zh",
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { answer?: string };
      setTurns((prev) => [
        ...prev,
        {
          role: "assistant",
          content: data.answer || t("No explanation returned."),
        },
      ]);
    } catch {
      setTurns((prev) => [
        ...prev,
        {
          role: "assistant",
          content: t("Side quick-ask is unavailable right now. You can escalate to the main board."),
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void askSideChannel(input);
  };

  const quickPrompts: string[] = [
    t("What does this part mean?"),
    t("Give me an everyday analogy"),
    ...(region.codeRefs.length > 0 ? [t("Explain this source code")] : []),
  ];

  const lastUserQ =
    [...turns].reverse().find((m) => m.role === "user")?.content ||
    t("Explain this framed part on the whiteboard");

  return (
    <div
      onPointerDown={(e) => e.stopPropagation()}
      className="absolute right-4 top-4 z-30 flex max-h-[calc(100%-32px)] w-[min(360px,calc(100%-32px))] flex-col overflow-hidden rounded-2xl border shadow-[0_16px_44px_rgba(24,20,14,0.2)] backdrop-blur-md"
      style={{
        background: "var(--wb-studio-pill-bg)",
        borderColor: "color-mix(in srgb, var(--wb-accent) 36%, var(--wb-studio-pill-border))",
        color: "var(--wb-studio-ink)",
      }}
    >
      {/* Header */}
      <div
        className="flex items-center justify-between gap-2 border-b px-3.5 py-2.5"
        style={{ borderColor: "var(--wb-studio-pill-border)" }}
      >
        <div className="flex min-w-0 items-center gap-1.5">
          <Scan size={14} style={{ color: "var(--wb-accent)" }} className="shrink-0" />
          <span className="truncate text-[12.5px] font-semibold">
            {t("Framed quick-ask")}
          </span>
          <span className="rounded-full px-1.5 py-0.5 text-[10px] opacity-65">
            {t("Side note")}
          </span>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={t("Close")}
          className="inline-flex h-6 w-6 items-center justify-center rounded-full opacity-65 transition-opacity hover:bg-black/5 hover:opacity-100"
        >
          <X size={13.5} />
        </button>
      </div>

      {/* Framed Element Chips */}
      {region.elementSummaries.length > 0 ? (
        <div
          className="flex flex-wrap gap-1 border-b px-3.5 py-2"
          style={{ borderColor: "var(--wb-studio-pill-border)" }}
        >
          {region.elementSummaries.slice(0, 4).map((label, idx) => (
            <span
              key={idx}
              className="max-w-full truncate rounded-full px-2 py-0.5 text-[10.5px] font-medium"
              style={{
                background: "color-mix(in srgb, var(--wb-accent) 12%, transparent)",
                color: "var(--wb-accent)",
              }}
            >
              {label}
            </span>
          ))}
        </div>
      ) : null}

      {/* Quick Prompts or Conversation Body */}
      <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto px-3.5 py-3">
        {turns.length === 0 ? (
          <div className="space-y-2">
            <p className="text-[12px] leading-relaxed opacity-75">
              {t("Ask about this framed detail without interrupting the main lesson:")}
            </p>
            <div className="flex flex-wrap gap-1.5">
              {quickPrompts.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => void askSideChannel(prompt)}
                  className="inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11.5px] font-medium transition-colors hover:bg-black/5"
                  style={{ borderColor: "var(--wb-studio-pill-border)" }}
                >
                  <Sparkles size={11} style={{ color: "var(--wb-accent)" }} />
                  <span>{prompt}</span>
                </button>
              ))}
            </div>
          </div>
        ) : (
          turns.map((turn, idx) => (
            <div
              key={idx}
              className={`rounded-xl px-3 py-2 text-[12.5px] leading-relaxed ${
                turn.role === "user" ? "ml-6 font-medium" : "mr-2"
              }`}
              style={{
                background:
                  turn.role === "user"
                    ? "color-mix(in srgb, var(--wb-accent) 13%, transparent)"
                    : "rgba(0,0,0,0.04)",
              }}
            >
              {turn.content}
            </div>
          ))
        )}
        {loading ? (
          <div className="flex items-center gap-1.5 text-[12px] opacity-70">
            <Loader2 size={13} className="animate-spin" />
            <span>{t("Thinking...")}</span>
          </div>
        ) : null}
      </div>

      {/* Input + Escalate Footer */}
      <div
        className="border-t px-3 py-2.5"
        style={{ borderColor: "var(--wb-studio-pill-border)" }}
      >
        <form onSubmit={handleSubmit} className="flex items-center gap-1.5">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={t("Ask a quick follow-up...")}
            className="min-w-0 flex-1 rounded-xl border px-2.5 py-1.5 text-[12.5px] outline-none"
            style={{
              background: "rgba(255,255,255,0.65)",
              borderColor: "var(--wb-studio-pill-border)",
              color: "var(--wb-studio-ink)",
            }}
          />
          <button
            type="submit"
            disabled={!input.trim() || loading}
            aria-label={t("Send")}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl transition-opacity disabled:opacity-35"
            style={{ background: "var(--wb-studio-fill)", color: "#ffffff" }}
          >
            <Send size={13} />
          </button>
        </form>
        <div className="mt-2 flex items-center justify-between text-[11px]">
          <button
            type="button"
            onClick={() => onEscalateToMainBoard(lastUserQ)}
            className="inline-flex items-center gap-1 opacity-75 transition-opacity hover:opacity-100"
            style={{ color: "var(--wb-accent)" }}
          >
            <ArrowUpRight size={12} />
            <span>{t("Draw this on main board")}</span>
          </button>
          <span className="opacity-45">Ctrl /</span>
        </div>
      </div>
    </div>
  );
}
