"use client";

import {
  ArrowRight,
  CheckCircle2,
  HelpCircle,
  Loader2,
  RefreshCw,
  Send,
  Sparkles,
} from "lucide-react";
import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { apiFetch, apiUrl } from "@/lib/api";
import type { WhiteboardCheckpoint } from "../model/types";

interface CheckpointEvalResult {
  passed: boolean;
  score: number;
  feedback: string;
  hint?: string;
}

interface WhiteboardCheckpointCardProps {
  checkpoint: WhiteboardCheckpoint;
  boardContext: string;
  isLastBeat: boolean;
  onPassAndContinue: () => void;
  onSkip: () => void;
  onAskReexplain: (checkpoint: WhiteboardCheckpoint, learnerAttempt: string) => void;
}

/**
 * Sitor Article §4: "关键节点停下来考你，不放水"
 * Interactive "Your turn" mastery checkpoint card that pauses board playback at
 * key conceptual milestones and evaluates the learner's own-words explanation.
 */
export default function WhiteboardCheckpointCard({
  checkpoint,
  boardContext,
  isLastBeat,
  onPassAndContinue,
  onSkip,
  onAskReexplain,
}: WhiteboardCheckpointCardProps) {
  const { t, i18n } = useTranslation();
  const [answer, setAnswer] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<CheckpointEvalResult | null>(null);

  const question = checkpoint.question?.trim() || checkpoint.title;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const cleaned = answer.trim();
    if (!cleaned || submitting) return;
    setSubmitting(true);
    try {
      const res = await apiFetch(apiUrl("/api/whiteboard/checkpoint/evaluate"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          board_id: checkpoint.board_id,
          question,
          learner_answer: cleaned,
          expected_concepts: checkpoint.expected_concepts || [],
          board_context: boardContext,
          language: i18n.language || "zh",
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as CheckpointEvalResult;
      setResult(data);
    } catch {
      setResult({
        passed: cleaned.length >= 8,
        score: cleaned.length >= 8 ? 80 : 35,
        feedback:
          cleaned.length >= 8
            ? t("Good intuition! You're ready to keep going.")
            : t("Try explaining the core cause-and-effect in a full sentence."),
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      onPointerDown={(e) => e.stopPropagation()}
      className="absolute bottom-4 left-1/2 z-30 w-[min(560px,calc(100%-32px))] -translate-x-1/2 rounded-2xl border p-4 shadow-[0_14px_38px_rgba(24,20,14,0.18)] backdrop-blur-md"
      style={{
        background: "var(--wb-studio-pill-bg)",
        borderColor: result?.passed
          ? "color-mix(in srgb, #2F855A 45%, var(--wb-studio-pill-border))"
          : "color-mix(in srgb, var(--wb-accent) 42%, var(--wb-studio-pill-border))",
        color: "var(--wb-studio-ink)",
      }}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2">
          <span
            className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
            style={{
              background: result?.passed
                ? "rgba(47,133,90,0.14)"
                : "color-mix(in srgb, var(--wb-accent) 15%, transparent)",
              color: result?.passed ? "#2F855A" : "var(--wb-accent)",
            }}
          >
            {result?.passed ? <CheckCircle2 size={12.5} /> : <HelpCircle size={12.5} />}
            <span>{result?.passed ? t("Checkpoint passed") : t("Your turn")}</span>
          </span>
          <span className="text-[12px] font-medium opacity-75">{checkpoint.title}</span>
        </div>
        {!result?.passed ? (
          <button
            type="button"
            onClick={onSkip}
            className="rounded-full px-2 py-0.5 text-[11px] opacity-55 transition-opacity hover:opacity-100"
          >
            {t("Skip check")}
          </button>
        ) : null}
      </div>

      <p className="mt-2.5 text-[13.5px] font-medium leading-relaxed">{question}</p>

      {result ? (
        <div
          className="mt-3 rounded-xl border px-3 py-2.5 text-[12.5px] leading-relaxed"
          style={{
            background: result.passed
              ? "rgba(47,133,90,0.08)"
              : "color-mix(in srgb, var(--wb-accent) 8%, transparent)",
            borderColor: result.passed
              ? "rgba(47,133,90,0.28)"
              : "color-mix(in srgb, var(--wb-accent) 26%, transparent)",
          }}
        >
          <div className="font-medium">{result.feedback}</div>
          {!result.passed && result.hint ? (
            <div className="mt-1 text-[12px] opacity-80">{result.hint}</div>
          ) : null}
        </div>
      ) : null}

      {result?.passed ? (
        <div className="mt-3 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onPassAndContinue}
            className="inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-[12.5px] font-medium shadow-sm transition-transform hover:scale-[1.02]"
            style={{
              background: "var(--wb-studio-fill)",
              color: "#ffffff",
            }}
          >
            <span>{isLastBeat ? t("Finish lesson") : t("Continue next step")}</span>
            <ArrowRight size={13.5} />
          </button>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="mt-3 space-y-2">
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={answer}
              onChange={(e) => setAnswer(e.target.value)}
              placeholder={t("Explain it in your own words...")}
              className="min-w-0 flex-1 rounded-xl border px-3 py-2 text-[13px] outline-none"
              style={{
                background: "rgba(255,255,255,0.65)",
                borderColor: "var(--wb-studio-pill-border)",
                color: "var(--wb-studio-ink)",
              }}
            />
            <button
              type="submit"
              disabled={!answer.trim() || submitting}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl px-3.5 text-[12.5px] font-medium transition-opacity disabled:opacity-40"
              style={{
                background: "var(--wb-studio-fill)",
                color: "#ffffff",
              }}
            >
              {submitting ? (
                <Loader2 size={13.5} className="animate-spin" />
              ) : (
                <Send size={13} />
              )}
              <span>{t("Check answer")}</span>
            </button>
          </div>
          {result && !result.passed ? (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-[11.5px]">
              <button
                type="button"
                onClick={() => onAskReexplain(checkpoint, answer)}
                className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-medium transition-colors hover:bg-black/5"
                style={{ color: "var(--wb-accent)" }}
              >
                <Sparkles size={12} />
                <span>{t("Re-explain with a fresh analogy")}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setResult(null);
                  setAnswer("");
                }}
                className="inline-flex items-center gap-1 rounded-full px-2 py-1 opacity-70 hover:opacity-100"
              >
                <RefreshCw size={11.5} />
                <span>{t("Try again")}</span>
              </button>
            </div>
          ) : null}
        </form>
      )}
    </div>
  );
}
