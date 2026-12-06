"use client";

import {
  BookOpenCheck,
  Clock,
  Eye,
  Loader2,
  Play,
  Trash2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { apiFetch, apiUrl } from "@/lib/api";
import type { WhiteboardReviewCard } from "../model/types";

interface WhiteboardReviewDrawerProps {
  open: boolean;
  onClose: () => void;
  onStartRecall: (card: WhiteboardReviewCard) => void;
  onReplayCard: (card: WhiteboardReviewCard) => void;
  onCountChange?: (dueCount: number) => void;
}

function formatDueBadge(card: WhiteboardReviewCard, t: (k: string, opts?: Record<string, unknown>) => string): string {
  if (card.is_due) return t("Due now");
  const diffHours = Math.max(1, Math.round((card.next_review_at * 1000 - Date.now()) / 3600000));
  if (diffHours < 24) return t("In {{hours}}h", { hours: diffHours });
  const days = Math.max(1, Math.round(diffHours / 24));
  return t("In {{days}}d", { days });
}

/**
 * Sitor Article §5: "每学完一节，板书和要点自动收进复习库；过几天快忘时调出原板书看图回忆或从头重播"
 */
export default function WhiteboardReviewDrawer({
  open,
  onClose,
  onStartRecall,
  onReplayCard,
  onCountChange,
}: WhiteboardReviewDrawerProps) {
  const { t } = useTranslation();
  const [tab, setTab] = useState<"due" | "all">("due");
  const [cards, setCards] = useState<WhiteboardReviewCard[]>([]);
  const [dueCount, setDueCount] = useState(0);
  const [loading, setLoading] = useState(false);

  const loadCards = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch(apiUrl("/api/whiteboard/reviews"));
      if (!res.ok) return;
      const data = (await res.json()) as {
        cards?: WhiteboardReviewCard[];
        due_count?: number;
      };
      const nextCards = Array.isArray(data.cards) ? data.cards : [];
      const nextDue = Number(data.due_count || 0);
      setCards(nextCards);
      setDueCount(nextDue);
      onCountChange?.(nextDue);
    } finally {
      setLoading(false);
    }
  }, [onCountChange]);

  useEffect(() => {
    if (open) {
      void loadCards();
    }
  }, [open, loadCards]);

  const handleDelete = async (reviewId: string) => {
    const res = await apiFetch(apiUrl(`/api/whiteboard/reviews/${encodeURIComponent(reviewId)}`), {
      method: "DELETE",
    });
    if (res.ok) {
      await loadCards();
    }
  };

  if (!open) return null;

  const visibleCards = tab === "due" ? cards.filter((c) => c.is_due) : cards;

  return (
    <div
      className="fixed inset-0 z-[85] flex justify-end bg-black/35 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <aside
        onClick={(e) => e.stopPropagation()}
        className="flex h-full w-[min(420px,92vw)] flex-col border-l shadow-2xl"
        style={{
          background: "var(--wb-studio-pill-bg)",
          borderColor: "var(--wb-studio-pill-border)",
          color: "var(--wb-studio-ink)",
        }}
      >
        <div
          className="flex items-center justify-between border-b px-5 py-4"
          style={{ borderColor: "var(--wb-studio-pill-border)" }}
        >
          <div className="flex items-center gap-2">
            <BookOpenCheck size={17} style={{ color: "var(--wb-accent)" }} />
            <h2 className="font-serif text-[16px] font-semibold">
              {t("Whiteboard review library")}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("Close")}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg opacity-70 hover:bg-black/5 hover:opacity-100"
          >
            <X size={16} />
          </button>
        </div>

        <div
          className="flex items-center gap-2 border-b px-5 py-2.5"
          style={{ borderColor: "var(--wb-studio-pill-border)" }}
        >
          <button
            type="button"
            onClick={() => setTab("due")}
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[12px] font-medium transition-colors ${
              tab === "due" ? "shadow-xs" : "opacity-65 hover:opacity-100"
            }`}
            style={
              tab === "due"
                ? {
                    background: "color-mix(in srgb, var(--wb-accent) 16%, transparent)",
                    color: "var(--wb-accent)",
                  }
                : undefined
            }
          >
            <span>{t("Due for review")}</span>
            <span className="font-mono text-[11px]">({dueCount})</span>
          </button>
          <button
            type="button"
            onClick={() => setTab("all")}
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[12px] font-medium transition-colors ${
              tab === "all" ? "shadow-xs" : "opacity-65 hover:opacity-100"
            }`}
            style={
              tab === "all"
                ? {
                    background: "rgba(0,0,0,0.08)",
                    color: "var(--wb-studio-ink)",
                  }
                : undefined
            }
          >
            <span>{t("All archived")}</span>
            <span className="font-mono text-[11px]">({cards.length})</span>
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4">
          {loading ? (
            <div className="flex items-center justify-center gap-2 py-12 text-[13px] opacity-65">
              <Loader2 size={15} className="animate-spin" />
              <span>{t("Loading")}</span>
            </div>
          ) : visibleCards.length === 0 ? (
            <div className="rounded-2xl border border-dashed px-4 py-10 text-center text-[13px] opacity-70">
              {tab === "due"
                ? t("No boards due right now. Save a whiteboard after a lesson to review it later.")
                : t("No archived whiteboards yet. Click 'Save to review' on any board to build your spaced-repetition deck.")}
            </div>
          ) : (
            visibleCards.map((card) => (
              <div
                key={card.review_id}
                className="rounded-2xl border p-3.5 transition-shadow hover:shadow-sm"
                style={{
                  borderColor: "var(--wb-studio-pill-border)",
                  background: "rgba(255,255,255,0.55)",
                }}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[14px] font-semibold">{card.title}</div>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] opacity-70">
                      <span
                        className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium"
                        style={{
                          background: card.is_due
                            ? "color-mix(in srgb, var(--wb-accent) 16%, transparent)"
                            : "rgba(0,0,0,0.06)",
                          color: card.is_due ? "var(--wb-accent)" : "inherit",
                        }}
                      >
                        <Clock size={10.5} />
                        {formatDueBadge(card, t)}
                      </span>
                      <span>
                        {t("{{count}} beats", { count: card.beats.length })}
                      </span>
                      <span>
                        {t("Reviewed {{count}}x", { count: card.review_count })}
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleDelete(card.review_id)}
                    aria-label={t("Delete")}
                    className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg opacity-50 hover:bg-black/5 hover:opacity-100"
                  >
                    <Trash2 size={13.5} />
                  </button>
                </div>

                {card.summary ? (
                  <p className="mt-2 line-clamp-2 text-[12px] leading-relaxed opacity-75">
                    {card.summary}
                  </p>
                ) : null}

                <div className="mt-3 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onStartRecall(card);
                    }}
                    className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl px-3 py-1.5 text-[12px] font-medium text-white shadow-xs transition-opacity hover:opacity-95"
                    style={{ background: "var(--wb-accent)" }}
                  >
                    <Eye size={13} />
                    <span>{t("Visual recall")}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onReplayCard(card);
                    }}
                    className="inline-flex items-center justify-center gap-1 rounded-xl border px-3 py-1.5 text-[12px] font-medium transition-colors hover:bg-black/5"
                    style={{ borderColor: "var(--wb-studio-pill-border)" }}
                  >
                    <Play size={12.5} />
                    <span>{t("Replay lesson")}</span>
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </aside>
    </div>
  );
}
