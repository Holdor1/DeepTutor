"use client";

import {
  ArrowUp,
  BookmarkCheck,
  BookmarkPlus,
  BookOpenCheck,
  ChevronLeft,
  Columns2,
  Download,
  Eye,
  EyeOff,
  FolderGit2,
  LogOut,
  MessageSquare,
  PenLine,
  Play,
  Route,
  Sparkles,
  SunMoon,
  X,
} from "lucide-react";
import { useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
} from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { apiFetch, apiUrl } from "@/lib/api";
import { scopedUrl } from "@/lib/workspace-scope";
import { BoardDirector } from "../engine/BoardDirector";
import { exportBoardAsPng } from "../engine/export-board";
import { SITOR_MARKERS } from "../engine/rough-renderer";
import { VoiceNarrator } from "../engine/VoiceNarrator";
import type {
  ActivePenTip,
  StudentStroke,
  WhiteboardBeatPayload,
  WhiteboardCheckpoint,
  WhiteboardElement,
  WhiteboardInterruptPayload,
  WhiteboardReviewCard,
  WhiteboardSelectionPayload,
} from "../model/types";
import {
  materializeElementsAtBeat,
  whiteboardStore,
} from "../store/WhiteboardStore";
import WhiteboardCheckpointCard from "./WhiteboardCheckpointCard";
import WhiteboardControls from "./WhiteboardControls";
import WhiteboardQuickAskPopover, {
  type FramedQuickAskRegion,
} from "./WhiteboardQuickAskPopover";
import WhiteboardReviewDrawer from "./WhiteboardReviewDrawer";
import WhiteboardStage from "./WhiteboardStage";
import WhiteboardTray from "./WhiteboardTray";
import "./whiteboard-theme.css";

export interface WhiteboardTabBodyProps {
  sessionKey: string;
  boardId?: string;
  /** Full-stage Sitor /learn classroom mode vs side-panel split mode. */
  mode?: "panel" | "classroom";
  sessionTitle?: string;
  /** True while the AI turn is actively streaming/thinking. */
  isLoadingTurn?: boolean;
  onSwitchToChat?: () => void;
  onEndLesson?: () => void;
  onSwitchToSplit?: () => void;
  onOpenCodebaseModal?: () => void;
  mountedRepoCount?: number;
  onAskQuestion?: (
    question: string,
    selection?: WhiteboardSelectionPayload,
    interruptedAt?: WhiteboardInterruptPayload,
  ) => void;
}

/**
 * 4-beat Sitor-style preview demo built purely on our declarative whiteboard DSL
 * so learners immediately experience BOTH Sitor's loading state ("在规划这块板面…")
 * AND live stroke-by-stroke marker drawing with lifted tray pens & karaoke subtitles.
 */
const SAMPLE_DEMO_BEATS: WhiteboardBeatPayload[] = [
  {
    board_id: "sample_demo",
    revision: 1,
    beat_id: "sample_beat_1",
    beat_index: 0,
    title: "太阳与大气层",
    board_title: "为什么天空是蓝的？",
    layout: "free_zone",
    narration: "太阳光穿过地球外层的大气层照向地面，我们先画出太阳、大气层和地平线。",
    duration_ms: 4200,
    ops: [
      {
        op: "add",
        element: {
          kind: "text",
          id: "demo_title",
          text: "为什么天空是蓝的？",
          variant: "title",
          align: "center",
          tone: "neutral",
          placement: { x: 50, y: 12 },
        },
      },
      {
        op: "add",
        element: {
          kind: "node",
          id: "demo_sun",
          shape: "sun",
          tone: "amber",
          fill_style: "hachure",
          placement: { x: 16, y: 39, w: 13.5, h: 24 },
        },
      },
      {
        op: "add",
        element: {
          kind: "sketch",
          id: "demo_atmo_arc",
          shape: "curve",
          tone: "blue",
          stroke_width: 2.2,
          points: [
            [29, 89],
            [37, 65],
            [53, 47],
            [72, 36],
            [92, 31],
          ],
        },
      },
      {
        op: "add",
        element: {
          kind: "text",
          id: "demo_atmo_label",
          text: "大气层",
          variant: "label",
          tone: "blue",
          placement: { x: 88, y: 25 },
        },
      },
      {
        op: "add",
        element: {
          kind: "sketch",
          id: "demo_ground",
          shape: "curve",
          tone: "neutral",
          stroke_width: 2.8,
          points: [
            [30, 88],
            [58, 84],
            [92, 84],
          ],
        },
      },
    ],
  },
  {
    board_id: "sample_demo",
    revision: 2,
    beat_id: "sample_beat_2",
    beat_index: 1,
    title: "空气分子",
    layout: "free_zone",
    narration: "大气层里漂浮着无数微小的空气分子，它们就像拦路的小障碍。",
    duration_ms: 3400,
    ops: [
      {
        op: "add",
        element: {
          kind: "node",
          id: "demo_m1",
          shape: "dot",
          tone: "neutral",
          placement: { x: 48, y: 70 },
        },
      },
      {
        op: "add",
        element: {
          kind: "node",
          id: "demo_m2",
          shape: "dot",
          tone: "neutral",
          placement: { x: 56, y: 54 },
        },
      },
      {
        op: "add",
        element: {
          kind: "node",
          id: "demo_m3",
          shape: "dot",
          tone: "neutral",
          placement: { x: 60, y: 76 },
        },
      },
      {
        op: "add",
        element: {
          kind: "node",
          id: "demo_m4",
          shape: "dot",
          tone: "neutral",
          placement: { x: 66, y: 63 },
        },
      },
      {
        op: "add",
        element: {
          kind: "node",
          id: "demo_m5",
          shape: "dot",
          tone: "neutral",
          placement: { x: 75, y: 61 },
        },
      },
      {
        op: "add",
        element: {
          kind: "text",
          id: "demo_mol_label",
          text: "空气分子",
          variant: "label",
          tone: "neutral",
          placement: { x: 41, y: 78 },
        },
      },
    ],
  },
  {
    board_id: "sample_demo",
    revision: 3,
    beat_id: "sample_beat_3",
    beat_index: 2,
    title: "空气挡住了谁",
    layout: "free_zone",
    narration: "红光的波很长，步子迈得大，能轻松跨过微小的空气分子继续前进。",
    duration_ms: 3600,
    ops: [
      {
        op: "add",
        element: {
          kind: "sketch",
          id: "demo_red_wave",
          shape: "wave",
          tone: "red",
          stroke_width: 2.3,
          wavelength: 9.2,
          amplitude: 1.9,
          points: [
            [22.5, 39],
            [45, 41],
            [68, 46],
            [86, 54],
          ],
        },
      },
      {
        op: "add",
        element: {
          kind: "text",
          id: "demo_red_label",
          text: "红光 · 波长较长",
          variant: "caption",
          tone: "red",
          placement: { x: 42, y: 34 },
        },
      },
    ],
  },
  {
    board_id: "sample_demo",
    revision: 4,
    beat_id: "sample_beat_4",
    beat_index: 3,
    title: "蓝光被散射开",
    layout: "free_zone",
    narration: "而蓝光的波很短，一撞上空气分子就向四面八方散射，把整片天空染成了蓝色！",
    duration_ms: 4000,
    ops: [
      {
        op: "add",
        element: {
          kind: "sketch",
          id: "demo_blue_wave",
          shape: "wave",
          tone: "blue",
          stroke_width: 2.2,
          wavelength: 3.3,
          amplitude: 1.45,
          points: [
            [22.5, 43],
            [38, 49],
            [54.5, 53.6],
          ],
        },
      },
      {
        op: "add",
        element: {
          kind: "sketch",
          id: "demo_blue_scatter",
          shape: "rays",
          tone: "blue",
          stroke_width: 1.9,
          arrow: "end",
          points: [
            [56, 54],
            [47, 44],
            [63, 44],
            [67, 53],
            [63, 65],
            [49, 63],
          ],
        },
      },
      {
        op: "add",
        element: {
          kind: "text",
          id: "demo_blue_label",
          text: "蓝光向四周散射 → 蓝色天空",
          variant: "label",
          tone: "blue",
          placement: { x: 74, y: 74 },
        },
      },
    ],
  },
];

export default function WhiteboardTabBody({
  sessionKey,
  mode = "panel",
  sessionTitle,
  isLoadingTurn = false,
  onSwitchToChat,
  onEndLesson,
  onSwitchToSplit,
  onOpenCodebaseModal,
  mountedRepoCount = 0,
  onAskQuestion,
}: WhiteboardTabBodyProps) {
  const { t } = useTranslation();
  const router = useRouter();
  const [toolMode, setToolMode] = useState<"pan" | "pen" | "select">("pan");
  const [selectedSlot, setSelectedSlot] = useState<ActivePenTip["markerSlot"]>("red");
  const [penColor, setPenColor] = useState<string>(SITOR_MARKERS[2].whiteboardColor);
  const [showSubtitles, setShowSubtitles] = useState(true);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [demoPlanning, setDemoPlanning] = useState(false);

  // Feature 1: Interactive "Your turn" checkpoint verification state
  const [passedCheckpointIds, setPassedCheckpointIds] = useState<string[]>([]);

  // Feature 2: Side-channel box-select quick-ask popover
  const [quickAskRegion, setQuickAskRegion] = useState<FramedQuickAskRegion | null>(null);

  // Feature 3: Spaced-repetition whiteboard review archive & visual recall mode
  const [reviewDrawerOpen, setReviewDrawerOpen] = useState(false);
  const [dueReviewCount, setDueReviewCount] = useState(0);
  const [savingReview, setSavingReview] = useState(false);
  const [savedReviewNotice, setSavedReviewNotice] = useState(false);
  const [recallSession, setRecallSession] = useState<{
    card: WhiteboardReviewCard;
    unveiled: boolean;
    gradedMessage?: string;
  } | null>(null);

  // Raise-hand / Box-Select quick ask bar state
  const [askOpen, setAskOpen] = useState(false);
  const [askText, setAskText] = useState("");
  const [pendingSelection, setPendingSelection] = useState<{
    elementIds: string[];
    bbox: [number, number, number, number];
  } | null>(null);
  const askInputRef = useRef<HTMLInputElement>(null);
  const demoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const sessionState = useSyncExternalStore(
    useCallback((cb) => whiteboardStore.subscribe(sessionKey, cb), [sessionKey]),
    () => whiteboardStore.getSnapshot(sessionKey),
    () => whiteboardStore.getSnapshot(sessionKey),
  );

  // Track which arrival seq was present when a live turn started so the
  // Sitor "在规划这块板面…" state clears the moment the first beat arrives.
  const [turnStartSeq, setTurnStartSeq] = useState<number | null>(null);
  const [prevLoadingTurn, setPrevLoadingTurn] = useState(isLoadingTurn);
  if (isLoadingTurn !== prevLoadingTurn) {
    setPrevLoadingTurn(isLoadingTurn);
    setTurnStartSeq(isLoadingTurn ? sessionState.liveArrivalSeq : null);
  }

  const isWaitingForBeat =
    isLoadingTurn &&
    turnStartSeq !== null &&
    sessionState.liveArrivalSeq <= turnStartSeq;
  const isPlanning = demoPlanning || isWaitingForBeat;

  const director = useMemo(() => new BoardDirector(), []);
  const narrator = useMemo(() => new VoiceNarrator(), []);

  useEffect(() => {
    void whiteboardStore.hydrateSession(sessionKey);
    void apiFetch(apiUrl("/api/whiteboard/reviews"))
      .then((res) => (res.ok ? (res.json() as Promise<{ due_count?: number }>) : null))
      .then((data) => {
        if (data && typeof data.due_count === "number") {
          setDueReviewCount(data.due_count);
        }
      })
      .catch(() => {});
    return () => {
      narrator.stop();
      director.setVoiceClockBeat(null);
      director.pause();
      if (demoTimerRef.current) clearTimeout(demoTimerRef.current);
    };
  }, [sessionKey, director, narrator]);

  useEffect(
    () => () => {
      narrator.destroy();
      director.destroy();
    },
    [director, narrator],
  );

  useEffect(() => {
    director.setBeats(sessionState.beats, {
      autoplayNew: sessionState.liveArrivalSeq > 0,
    });
  }, [director, sessionState.beats, sessionState.liveArrivalSeq]);

  const directorSnap = useSyncExternalStore(
    director.subscribe,
    director.getSnapshot,
    director.getSnapshot,
  );

  // Register unpassed interactive checkpoint revisions with BoardDirector so
  // playback automatically pauses at "Your turn" checkpoints.
  const unpassedCheckpoints = useMemo(
    () =>
      sessionState.checkpoints.filter(
        (cp) =>
          Boolean(cp.question?.trim()) &&
          !passedCheckpointIds.includes(cp.checkpoint_id),
      ),
    [sessionState.checkpoints, passedCheckpointIds],
  );

  useEffect(() => {
    director.setCheckpointGateRevisions(unpassedCheckpoints.map((cp) => cp.revision));
  }, [director, unpassedCheckpoints]);

  const activeCheckpoint: WhiteboardCheckpoint | null = useMemo(() => {
    if (recallSession) return null;
    const beat = sessionState.beats[directorSnap.activeBeatIndex];
    if (!beat) return null;
    if (directorSnap.status === "playing" || directorSnap.beatProgress < 0.96) return null;
    return (
      unpassedCheckpoints.find((cp) => cp.revision === beat.revision) ?? null
    );
  }, [
    recallSession,
    sessionState.beats,
    directorSnap.activeBeatIndex,
    directorSnap.status,
    directorSnap.beatProgress,
    unpassedCheckpoints,
  ]);

  // Keep voice playback speed synchronized with the director's playback speed.
  useEffect(() => {
    narrator.setSpeed(directorSnap.speed);
  }, [narrator, directorSnap.speed]);

  // Synced Edge TTS Voice Clock: when playing with sound enabled, speak each beat's
  // narration via DeepTutor's built-in /api/voice/tts and drive stroke + karaoke progress
  // directly from the audio clock, prefetching the next beat for seamless transitions.
  const activeBeat = sessionState.beats[directorSnap.activeBeatIndex];
  const nextBeat = sessionState.beats[directorSnap.activeBeatIndex + 1];
  const activeBeatId = activeBeat?.beat_id || "";
  const activeNarration = activeBeat?.narration || "";
  const nextBeatId = nextBeat?.beat_id || "";
  const nextNarration = nextBeat?.narration || "";
  const isPlayingStatus = directorSnap.status === "playing";
  const activeBeatIdx = directorSnap.activeBeatIndex;

  useEffect(() => {
    if (!soundEnabled || !isPlayingStatus || !activeBeatId || !activeNarration.trim()) {
      narrator.stop();
      director.setVoiceClockBeat(null);
      return;
    }

    if (nextBeatId && nextNarration.trim()) {
      narrator.prefetch(nextBeatId, nextNarration);
    }

    let cancelled = false;
    director.setVoiceClockBeat(activeBeatIdx);
    const safetyTimer = setTimeout(() => {
      if (!cancelled) {
        director.setVoiceClockBeat(null);
      }
    }, 3500);

    void narrator.speak(activeBeatId, activeNarration, director.getSnapshot().speed, {
      onStart: () => {
        clearTimeout(safetyTimer);
        if (!cancelled) {
          director.setVoiceClockBeat(activeBeatIdx);
        }
      },
      onProgress: (frac) => {
        if (!cancelled) {
          director.syncVoiceBeatProgress(activeBeatIdx, frac);
        }
      },
      onEnded: () => {
        clearTimeout(safetyTimer);
        if (!cancelled) {
          director.finishVoiceBeat(activeBeatIdx);
        }
      },
      onUnavailable: () => {
        clearTimeout(safetyTimer);
        if (!cancelled) {
          director.setVoiceClockBeat(null);
        }
      },
    });

    return () => {
      cancelled = true;
      clearTimeout(safetyTimer);
      narrator.stop();
      director.setVoiceClockBeat(null);
    };
  }, [
    soundEnabled,
    isPlayingStatus,
    activeBeatIdx,
    activeBeatId,
    activeNarration,
    nextBeatId,
    nextNarration,
    director,
    narrator,
  ]);

  const { elements, layout, elementBeatMap } = useMemo(() => {
    if (sessionState.beats.length === 0) {
      return {
        elements: [],
        layout: sessionState.layout,
        elementBeatMap: new Map<string, number>(),
      };
    }
    return materializeElementsAtBeat(sessionState.beats, directorSnap.activeBeatIndex);
  }, [sessionState.beats, sessionState.layout, directorSnap.activeBeatIndex]);

  useEffect(() => {
    if (askOpen) {
      requestAnimationFrame(() => askInputRef.current?.focus());
    }
  }, [askOpen]);

  // Keyboard shortcuts: Cmd/Ctrl+/ toggles Box-Select quick-ask;
  // ESC closes quick-ask / review drawer / ask bar -> exits pen/select -> exits fullscreen.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "/") {
        e.preventDefault();
        e.stopPropagation();
        setToolMode((prev) => (prev === "select" ? "pan" : "select"));
        return;
      }
      if (e.key !== "Escape") return;
      if (quickAskRegion) {
        e.stopPropagation();
        setQuickAskRegion(null);
        return;
      }
      if (reviewDrawerOpen) {
        e.stopPropagation();
        setReviewDrawerOpen(false);
        return;
      }
      if (askOpen) {
        e.stopPropagation();
        setAskOpen(false);
        return;
      }
      if (toolMode !== "pan") {
        e.stopPropagation();
        setToolMode("pan");
        return;
      }
      if (fullscreen) {
        e.stopPropagation();
        setFullscreen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [fullscreen, askOpen, toolMode, quickAskRegion, reviewDrawerOpen]);

  const handleSelectMarker = useCallback(
    (slot: ActivePenTip["markerSlot"], color: string) => {
      if (toolMode === "pen" && selectedSlot === slot) {
        setToolMode("pan");
      } else {
        setSelectedSlot(slot);
        setPenColor(color);
        setToolMode("pen");
      }
    },
    [toolMode, selectedSlot],
  );

  const handleTogglePen = useCallback(() => {
    setToolMode((prev) => (prev === "pen" ? "pan" : "pen"));
  }, []);

  const handleToggleBoxSelect = useCallback(() => {
    setToolMode((prev) => (prev === "select" ? "pan" : "select"));
  }, []);

  const handleBoxSelect = useCallback(
    (
      elementIds: string[],
      bbox: [number, number, number, number],
      anchorScreen: { x: number; y: number },
    ) => {
      narrator.stop();
      director.setVoiceClockBeat(null);
      director.pause();
      setToolMode("pan");
      const matched = elements.filter((el) => elementIds.includes(el.id));
      const summaries = matched
        .map((el) => {
          const text = el.label || el.title || el.text || el.body || el.latex || el.id;
          return el.code_ref ? `${text} (${el.code_ref})` : text;
        })
        .filter(Boolean);
      const codeRefs = matched
        .map((el) => el.code_ref)
        .filter((r): r is string => Boolean(r));
      setQuickAskRegion({
        elementIds,
        elementSummaries: summaries,
        codeRefs,
        bbox,
        anchorScreen,
      });
    },
    [director, elements, narrator],
  );

  const handleEscalateQuickAsk = useCallback(
    (question: string) => {
      if (!quickAskRegion) return;
      const region = quickAskRegion;
      setQuickAskRegion(null);
      const curBeat = sessionState.beats[directorSnap.activeBeatIndex];
      const selectionPayload: WhiteboardSelectionPayload = {
        board_id: sessionState.boardId || `session:${sessionKey}`,
        revision: sessionState.revision,
        element_ids: region.elementIds,
        bbox: region.bbox,
      };
      const interruptPayload: WhiteboardInterruptPayload | undefined = curBeat
        ? {
            board_id: sessionState.boardId || `session:${sessionKey}`,
            revision: sessionState.revision,
            beat_id: curBeat.beat_id,
            elapsed_ms: director.getElapsedMs(),
          }
        : undefined;
      if (onAskQuestion) {
        onAskQuestion(question, selectionPayload, interruptPayload);
      } else {
        setPendingSelection({ elementIds: region.elementIds, bbox: region.bbox });
        setAskText(question);
        setAskOpen(true);
      }
    },
    [
      director,
      directorSnap.activeBeatIndex,
      onAskQuestion,
      quickAskRegion,
      sessionKey,
      sessionState.beats,
      sessionState.boardId,
      sessionState.revision,
    ],
  );

  const handlePassCheckpoint = useCallback(
    (checkpointId: string) => {
      setPassedCheckpointIds((prev) =>
        prev.includes(checkpointId) ? prev : [...prev, checkpointId],
      );
      if (directorSnap.activeBeatIndex < sessionState.beats.length - 1) {
        director.nextBeat();
      }
    },
    [director, directorSnap.activeBeatIndex, sessionState.beats.length],
  );

  const handleReexplainCheckpoint = useCallback(
    (cp: WhiteboardCheckpoint, learnerAttempt: string) => {
      setPassedCheckpointIds((prev) =>
        prev.includes(cp.checkpoint_id) ? prev : [...prev, cp.checkpoint_id],
      );
      const prompt = `在检查点「${cp.title}」（问题：${cp.question || cp.title}）这里我还没完全绕明白（我刚才的回答是：${learnerAttempt || "不太确定"}）。请换一个更直观的生活类比，在白板旁边增量画个小例子再给我讲一遍。`;
      if (onAskQuestion) {
        onAskQuestion(prompt);
      } else {
        setAskText(prompt);
        setAskOpen(true);
      }
    },
    [onAskQuestion],
  );

  const handleArchiveToReview = useCallback(async () => {
    if (sessionState.beats.length === 0 || savingReview) return;
    setSavingReview(true);
    try {
      const title = sessionTitle?.trim() || sessionState.title || t("Interactive Blackboard");
      const takeaways = sessionState.beats
        .map((b) => (b.title ? `${b.title}：${b.narration || ""}` : b.narration || ""))
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 8);
      const summary = sessionState.beats
        .map((b) => b.narration || "")
        .filter(Boolean)
        .join(" ")
        .slice(0, 420);
      const res = await apiFetch(apiUrl("/api/whiteboard/reviews"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          board_id: sessionState.boardId || `session:${sessionKey}`,
          session_id: sessionKey,
          title,
          summary,
          takeaways,
          layout,
          theme: sessionState.theme,
          beats: sessionState.beats,
          initial_delay_days: 0,
        }),
      });
      if (res.ok) {
        setSavedReviewNotice(true);
        setDueReviewCount((c) => c + 1);
        setTimeout(() => setSavedReviewNotice(false), 2600);
      }
    } finally {
      setSavingReview(false);
    }
  }, [
    layout,
    savingReview,
    sessionKey,
    sessionState.beats,
    sessionState.boardId,
    sessionState.theme,
    sessionState.title,
    sessionTitle,
    t,
  ]);

  const loadReviewCardOntoStage = useCallback(
    (card: WhiteboardReviewCard, modeKind: "recall" | "replay") => {
      narrator.stop();
      director.setVoiceClockBeat(null);
      setQuickAskRegion(null);
      setPassedCheckpointIds([]);
      whiteboardStore.setTheme(sessionKey, card.theme || "whiteboard");
      card.beats.forEach((beat, idx) => {
        whiteboardStore.applyStreamEvent(sessionKey, {
          kind: "beat",
          payload: { ...beat, replaced: idx === 0 },
        });
      });
      if (modeKind === "recall") {
        setRecallSession({ card, unveiled: false });
        setTimeout(() => {
          director.seekToBeat(Math.max(0, card.beats.length - 1), 1);
        }, 30);
      } else {
        setRecallSession(null);
        setTimeout(() => {
          director.replayFromStart();
        }, 30);
      }
    },
    [director, narrator, sessionKey],
  );

  const handleGradeRecall = useCallback(
    async (quality: "again" | "hard" | "good" | "easy") => {
      if (!recallSession) return;
      const res = await apiFetch(
        apiUrl(`/api/whiteboard/reviews/${encodeURIComponent(recallSession.card.review_id)}/grade`),
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ quality }),
        },
      );
      if (res.ok) {
        const data = (await res.json()) as { card?: WhiteboardReviewCard };
        const days = data.card?.interval_days ?? 1;
        setDueReviewCount((c) => Math.max(0, c - 1));
        setRecallSession((prev) =>
          prev
            ? {
                ...prev,
                unveiled: true,
                gradedMessage:
                  days < 1
                    ? t("Scheduled to review again in 12 hours.")
                    : t("Great recall! Next review scheduled in {{days}} days.", {
                        days: Math.round(days),
                      }),
              }
            : null,
        );
      }
    },
    [recallSession, t],
  );

  const handleRaiseHand = useCallback(() => {
    narrator.stop();
    director.setVoiceClockBeat(null);
    director.pause();
    setAskOpen((prev) => !prev);
  }, [director, narrator]);

  const handleDrillDownElement = useCallback(
    (el: WhiteboardElement, intent: "explain" | "code") => {
      narrator.stop();
      director.setVoiceClockBeat(null);
      director.pause();
      const label = el.label || el.title || el.text || el.id;
      const prompt =
        intent === "code" && el.code_ref
          ? `请读取源码 \`${el.code_ref}\`，追踪「${label}」的核心实现与上下游调用链，并在白板上增量补充画图讲解。`
          : `请针对白板上的「${label}」深入展开讲解其核心原理与关键细节，并在白板上增量画图说明。`;
      const curBeat = sessionState.beats[directorSnap.activeBeatIndex];
      const selectionPayload: WhiteboardSelectionPayload = {
        board_id: sessionState.boardId || `session:${sessionKey}`,
        revision: sessionState.revision,
        element_ids: [el.id],
      };
      const interruptPayload: WhiteboardInterruptPayload | undefined = curBeat
        ? {
            board_id: sessionState.boardId || `session:${sessionKey}`,
            revision: sessionState.revision,
            beat_id: curBeat.beat_id,
            elapsed_ms: director.getElapsedMs(),
          }
        : undefined;
      if (onAskQuestion) {
        onAskQuestion(prompt, selectionPayload, interruptPayload);
      } else {
        setPendingSelection({ elementIds: [el.id], bbox: [0, 0, 0, 0] });
        setAskText(prompt);
        setAskOpen(true);
      }
    },
    [
      director,
      directorSnap.activeBeatIndex,
      narrator,
      onAskQuestion,
      sessionKey,
      sessionState.beats,
      sessionState.boardId,
      sessionState.revision,
    ],
  );

  const handleExportBoard = useCallback(async () => {
    if (elements.length === 0 || exporting) return;
    setExporting(true);
    try {
      await exportBoardAsPng({
        elements,
        layout,
        theme: sessionState.theme,
        studentStrokes: sessionState.studentStrokes,
        title: sessionTitle?.trim() || sessionState.title || "deeptutor-whiteboard",
      });
    } finally {
      setExporting(false);
    }
  }, [
    elements,
    exporting,
    layout,
    sessionState.studentStrokes,
    sessionState.theme,
    sessionState.title,
    sessionTitle,
  ]);

  const handleSaveToMastery = useCallback(() => {
    narrator.stop();
    director.pause();
    if (typeof navigator !== "undefined" && navigator.clipboard && elements.length > 0) {
      const outlineLines = elements
        .filter((el) => el.kind === "node" || el.kind === "section" || el.kind === "text")
        .map((el) => el.label || el.title || el.text || "")
        .filter(Boolean)
        .slice(0, 14);
      const summary = [
        sessionTitle?.trim() || sessionState.title || "",
        ...outlineLines.map((line) => `- ${line}`),
      ]
        .filter(Boolean)
        .join("\n");
      if (summary) {
        void navigator.clipboard.writeText(summary).catch(() => {});
      }
    }
    router.push(scopedUrl("/learning/mastery?create=1"));
  }, [director, elements, narrator, router, sessionState.title, sessionTitle]);

  const handleSubmitQuestion = useCallback(
    (e: FormEvent) => {
      e.preventDefault();
      const q = askText.trim();
      if (!q) return;
      const activeBeat = sessionState.beats[directorSnap.activeBeatIndex];
      const selectionPayload: WhiteboardSelectionPayload | undefined = pendingSelection
        ? {
            board_id: sessionState.boardId || `session:${sessionKey}`,
            revision: sessionState.revision,
            element_ids: pendingSelection.elementIds,
            bbox: pendingSelection.bbox,
          }
        : undefined;
      const interruptPayload: WhiteboardInterruptPayload | undefined = activeBeat
        ? {
            board_id: sessionState.boardId || `session:${sessionKey}`,
            revision: sessionState.revision,
            beat_id: activeBeat.beat_id,
            elapsed_ms: director.getElapsedMs(),
          }
        : undefined;

      setAskText("");
      setPendingSelection(null);
      setAskOpen(false);

      if (onAskQuestion) {
        onAskQuestion(q, selectionPayload, interruptPayload);
      } else if (onSwitchToChat) {
        onSwitchToChat();
      }
    },
    [
      askText,
      pendingSelection,
      sessionState.beats,
      sessionState.boardId,
      sessionState.revision,
      sessionKey,
      directorSnap.activeBeatIndex,
      director,
      onAskQuestion,
      onSwitchToChat,
    ],
  );

  const handleAddStudentStroke = useCallback(
    (stroke: StudentStroke) => {
      whiteboardStore.setStudentStrokes(sessionKey, [
        ...sessionState.studentStrokes,
        stroke,
      ]);
    },
    [sessionKey, sessionState.studentStrokes],
  );

  const handleUndoStroke = useCallback(() => {
    if (sessionState.studentStrokes.length === 0) return;
    whiteboardStore.setStudentStrokes(
      sessionKey,
      sessionState.studentStrokes.slice(0, -1),
    );
  }, [sessionKey, sessionState.studentStrokes]);

  const handleEraserClick = useCallback(() => {
    if (sessionState.studentStrokes.length > 0) {
      whiteboardStore.setStudentStrokes(sessionKey, []);
    } else if (toolMode !== "pan") {
      setToolMode("pan");
    }
  }, [sessionKey, sessionState.studentStrokes.length, toolMode]);

  const handleToggleTheme = useCallback(() => {
    const nextTheme = sessionState.theme === "chalkboard" ? "whiteboard" : "chalkboard";
    whiteboardStore.setTheme(sessionKey, nextTheme);
    const spec = SITOR_MARKERS.find((m) => m.slot === selectedSlot) ?? SITOR_MARKERS[2];
    setPenColor(nextTheme === "chalkboard" ? spec.chalkboardColor : spec.whiteboardColor);
  }, [sessionKey, sessionState.theme, selectedSlot]);

  const handleLoadSample = useCallback(() => {
    // Show authentic Sitor "在规划这块板面…" loading pen for 1.5s, then draw!
    setRecallSession(null);
    setPassedCheckpointIds([]);
    setDemoPlanning(true);
    if (demoTimerRef.current) clearTimeout(demoTimerRef.current);
    demoTimerRef.current = setTimeout(() => {
      setDemoPlanning(false);
      for (const beat of SAMPLE_DEMO_BEATS) {
        whiteboardStore.applyStreamEvent(sessionKey, { kind: "beat", payload: beat });
      }
      whiteboardStore.applyStreamEvent(sessionKey, {
        kind: "checkpoint",
        payload: {
          checkpoint_id: "sample_cp_rayleigh",
          board_id: "sample_demo",
          revision: 4,
          title: "瑞利散射原理检验",
          summary: "蓝光波长短，撞上空气分子更容易向四面八方散射。",
          takeaways: ["红光波长长，轻松跨过空气分子", "蓝光波长短，被散射到整个天空"],
          question: "轮到你了：用你自己的话解释，为什么白天看到的天空是蓝色的，而不是红色的？",
          expected_concepts: ["波长", "散射", "空气分子"],
        },
      });
      director.replayFromStart();
    }, 1500);
  }, [sessionKey, director]);

  const isClassroom = mode === "classroom" || fullscreen;
  const isPureLoading = isPlanning && sessionState.beats.length === 0;
  const aiActiveSlot: ActivePenTip["markerSlot"] | null = isPlanning
    ? "black"
    : (directorSnap.activeTip?.markerSlot ?? null);

  const headerTitle = sessionTitle?.trim() || sessionState.title || t("Interactive Blackboard");

  const content = (
    <div
      className={`dt-wb-root flex h-full w-full flex-col overflow-hidden ${
        isClassroom ? "px-6 pb-5 pt-0" : "px-4 pb-3 pt-3"
      }`}
      data-wb-theme={sessionState.theme}
    >
      {/* Top Sitor /learn Navigation Bar (shown in Full-Stage Classroom & Fullscreen) */}
      {isClassroom ? (
        <header className="relative flex h-[54px] shrink-0 items-center justify-between gap-4">
          {/* Left: < Session Title */}
          <button
            type="button"
            onClick={() => {
              if (fullscreen) setFullscreen(false);
              else onSwitchToChat?.();
            }}
            className="inline-flex min-w-0 max-w-[30%] items-center gap-1.5 rounded-lg px-2 py-1.5 text-[14px] font-medium transition-colors hover:bg-black/5"
            style={{ color: "var(--wb-studio-ink)" }}
          >
            <ChevronLeft size={16} strokeWidth={1.9} className="shrink-0 opacity-75" />
            <span className="truncate">{headerTitle}</span>
          </button>

          {/* Center: Exact Sitor [ 💬 对话 | ✎ 白板 ] Segmented Pill */}
          <div
            className="absolute left-1/2 top-1/2 flex -translate-x-1/2 -translate-y-1/2 items-center rounded-xl p-[3px]"
            style={{
              background:
                sessionState.theme === "chalkboard"
                  ? "rgba(255,255,255,0.08)"
                  : "rgba(42,38,32,0.075)",
            }}
          >
            <button
              type="button"
              onClick={() => {
                if (fullscreen) setFullscreen(false);
                onSwitchToChat?.();
              }}
              className="inline-flex items-center gap-1.5 rounded-[9px] px-3.5 py-1 text-[13px] font-medium transition-colors hover:opacity-100"
              style={{ color: "var(--wb-studio-muted)" }}
            >
              <MessageSquare size={13.5} strokeWidth={1.8} />
              <span>{t("Chat")}</span>
            </button>
            <button
              type="button"
              aria-current="page"
              className="inline-flex items-center gap-1.5 rounded-[9px] px-3.5 py-1 text-[13px] font-medium shadow-[0_1px_3px_rgba(0,0,0,0.08)]"
              style={{
                background: "var(--wb-studio-pill-bg)",
                color: "var(--wb-studio-ink)",
              }}
            >
              <PenLine size={13.5} strokeWidth={1.9} />
              <span>{t("Whiteboard")}</span>
            </button>
          </div>

          {/* Right: Codebase · Export HD · Mastery Path · Theme Toggle · Split View · End lesson */}
          <div className="flex items-center gap-1.5">
            {onOpenCodebaseModal ? (
              <button
                type="button"
                onClick={onOpenCodebaseModal}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-[12px] font-medium transition-colors hover:bg-black/5"
                style={{
                  borderColor: "var(--wb-studio-pill-border)",
                  color: "var(--wb-studio-ink)",
                }}
              >
                <FolderGit2 size={14} strokeWidth={1.85} style={{ color: "var(--wb-accent)" }} />
                <span className="hidden sm:inline">{t("Source repos")}</span>
                {mountedRepoCount > 0 ? (
                  <span
                    className="rounded-full px-1.5 py-0.2 text-[10px] font-semibold"
                    style={{
                      background: "color-mix(in srgb, var(--wb-accent) 16%, transparent)",
                      color: "var(--wb-accent)",
                    }}
                  >
                    {mountedRepoCount}
                  </span>
                ) : null}
              </button>
            ) : null}

            {elements.length > 0 ? (
              <>
                <button
                  type="button"
                  onClick={() => void handleArchiveToReview()}
                  disabled={savingReview}
                  className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-[12px] font-medium transition-colors hover:bg-black/5 disabled:opacity-45"
                  style={{
                    color: savedReviewNotice ? "#2F855A" : "var(--wb-studio-muted)",
                  }}
                  aria-label={t("Save board to review library")}
                >
                  {savedReviewNotice ? (
                    <BookmarkCheck size={14.5} strokeWidth={1.9} />
                  ) : (
                    <BookmarkPlus size={14.5} strokeWidth={1.8} />
                  )}
                  <span className="hidden lg:inline">
                    {savedReviewNotice ? t("Saved") : t("Save to review")}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleExportBoard()}
                  disabled={exporting}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg transition-colors hover:bg-black/5 disabled:opacity-40"
                  style={{ color: "var(--wb-studio-muted)" }}
                  aria-label={t("Export HD diagram")}
                >
                  <Download size={15} strokeWidth={1.8} />
                </button>
                <button
                  type="button"
                  onClick={handleSaveToMastery}
                  className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-[12px] font-medium transition-colors hover:bg-black/5"
                  style={{ color: "var(--wb-studio-muted)" }}
                  aria-label={t("Turn into Mastery path")}
                >
                  <Route size={14.5} strokeWidth={1.8} />
                  <span className="hidden md:inline">{t("Mastery path")}</span>
                </button>
              </>
            ) : null}

            <button
              type="button"
              onClick={() => setReviewDrawerOpen(true)}
              className="relative inline-flex h-8 items-center gap-1 rounded-lg px-2 text-[12px] font-medium transition-colors hover:bg-black/5"
              style={{ color: "var(--wb-studio-muted)" }}
              aria-label={t("Whiteboard review library")}
            >
              <BookOpenCheck size={14.5} strokeWidth={1.8} />
              <span className="hidden lg:inline">{t("Review")}</span>
              {dueReviewCount > 0 ? (
                <span
                  className="rounded-full px-1.5 text-[10px] font-semibold"
                  style={{
                    background: "color-mix(in srgb, var(--wb-accent) 16%, transparent)",
                    color: "var(--wb-accent)",
                  }}
                >
                  {dueReviewCount}
                </span>
              ) : null}
            </button>

            <button
              type="button"
              onClick={handleToggleTheme}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg transition-colors hover:bg-black/5"
              style={{ color: "var(--wb-studio-muted)" }}
              aria-label={t("Switch chalkboard / whiteboard")}
            >
              <SunMoon size={15} strokeWidth={1.8} />
            </button>

            {onSwitchToSplit ? (
              <button
                type="button"
                onClick={onSwitchToSplit}
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg transition-colors hover:bg-black/5"
                style={{ color: "var(--wb-studio-muted)" }}
                aria-label={t("Split view")}
              >
                <Columns2 size={15} strokeWidth={1.8} />
              </button>
            ) : null}

            <button
              type="button"
              onClick={() => {
                if (fullscreen) setFullscreen(false);
                else if (onEndLesson) onEndLesson();
                else onSwitchToChat?.();
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-1.5 text-[12.5px] font-medium shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition-all hover:shadow-sm"
              style={{
                background: "var(--wb-studio-pill-bg)",
                borderColor: "var(--wb-studio-pill-border)",
                color: "var(--wb-studio-ink)",
              }}
            >
              <span>{t("End lesson")}</span>
              <LogOut size={13} strokeWidth={1.8} className="opacity-70" />
            </button>
          </div>
        </header>
      ) : null}

      {/* Centered Sitor Classroom Stage (Physical Framed Board + Tray + Bottom Deck) */}
      <div
        className={`mx-auto flex min-h-0 w-full flex-1 flex-col justify-center ${
          isClassroom ? "max-w-[1140px] py-3" : "max-w-full"
        }`}
      >
        {/* Physical Satin-Aluminum (or Oak) Frame */}
        <div
          className={`dt-wb-physical-frame flex min-h-0 w-full flex-col ${
            isClassroom ? "max-h-[72vh] flex-1" : "flex-1"
          }`}
        >
          <div className="dt-wb-board-surface relative min-h-0 flex-1">
            {sessionState.beats.length > 0 || isPlanning ? (
              <WhiteboardStage
                elements={elements}
                elementBeatMap={elementBeatMap}
                layout={layout}
                theme={sessionState.theme}
                director={director}
                snapshot={directorSnap}
                toolMode={toolMode}
                penColor={penColor}
                studentStrokes={sessionState.studentStrokes}
                isPlanning={isPlanning}
                recallVeiled={Boolean(recallSession && !recallSession.unveiled)}
                onAddStudentStroke={handleAddStudentStroke}
                onBoxSelect={handleBoxSelect}
                onDrillDownElement={handleDrillDownElement}
              />
            ) : (
              <div className="flex h-full flex-col items-center justify-center px-8 text-center">
                <div
                  className="dt-wb-hand mb-3 text-[30px] font-medium tracking-[0.04em]"
                  style={{ color: "var(--wb-ink)" }}
                >
                  {t("Interactive Blackboard")}
                </div>
                <p
                  className="max-w-[400px] text-[13.5px] leading-relaxed"
                  style={{ color: "var(--wb-muted)" }}
                >
                  {t(
                    "Ask a question in chat with Blackboard enabled, and your tutor will sketch diagrams, formulas, and steps stroke by stroke right here.",
                  )}
                </p>
                <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                  <button
                    type="button"
                    onClick={handleLoadSample}
                    className="inline-flex items-center gap-2 rounded-full border px-5 py-2 text-[13px] font-medium shadow-sm transition-all hover:-translate-y-0.5 hover:shadow"
                    style={{
                      background: "var(--wb-studio-pill-bg)",
                      borderColor: "var(--wb-studio-pill-border)",
                      color: "var(--wb-studio-ink)",
                    }}
                  >
                    <Sparkles size={14} style={{ color: "var(--wb-accent)" }} />
                    <span>{t("Preview stroke animation")}</span>
                  </button>
                  {onAskQuestion ? (
                    <button
                      type="button"
                      onClick={() => setAskOpen(true)}
                      className="inline-flex items-center gap-1.5 rounded-full px-5 py-2 text-[13px] font-medium shadow-sm transition-all hover:-translate-y-0.5 hover:shadow"
                      style={{
                        background: "var(--wb-studio-fill)",
                        color: sessionState.theme === "chalkboard" ? "#141615" : "#ffffff",
                      }}
                    >
                      <span>{t("Raise hand to ask")}</span>
                    </button>
                  ) : null}
                </div>
              </div>
            )}

            {/* Feature 1: Interactive Sitor "Your turn" Checkpoint Card */}
            {activeCheckpoint ? (
              <WhiteboardCheckpointCard
                key={activeCheckpoint.checkpoint_id}
                checkpoint={activeCheckpoint}
                boardContext={sessionState.beats
                  .slice(0, directorSnap.activeBeatIndex + 1)
                  .map((b) => b.narration || b.title || "")
                  .filter(Boolean)
                  .join(" ")}
                isLastBeat={directorSnap.activeBeatIndex >= sessionState.beats.length - 1}
                onPassAndContinue={() => handlePassCheckpoint(activeCheckpoint.checkpoint_id)}
                onSkip={() => handlePassCheckpoint(activeCheckpoint.checkpoint_id)}
                onAskReexplain={handleReexplainCheckpoint}
              />
            ) : null}

            {/* Feature 2: Side-Channel Box-Select Quick-Ask Popover */}
            {quickAskRegion ? (
              <WhiteboardQuickAskPopover
                region={quickAskRegion}
                boardTitle={headerTitle}
                narrationContext={activeNarration}
                onClose={() => setQuickAskRegion(null)}
                onEscalateToMainBoard={handleEscalateQuickAsk}
              />
            ) : null}
          </div>
        </div>

        {/* Feature 3: Visual Recall Review Mode Banner */}
        {recallSession ? (
          <div
            className="mx-auto mt-3 flex w-full max-w-[720px] flex-col gap-2 rounded-2xl border px-4 py-3 shadow-sm"
            style={{
              background: "var(--wb-studio-pill-bg)",
              borderColor: "color-mix(in srgb, var(--wb-accent) 34%, var(--wb-studio-pill-border))",
              color: "var(--wb-studio-ink)",
            }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-[12.5px] font-medium">
                <BookOpenCheck size={14.5} style={{ color: "var(--wb-accent)" }} />
                <span>
                  {recallSession.unveiled
                    ? t("Check your recall against the board takeaways:")
                    : t("Look at the diagram and recall the core mechanism in your head...")}
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    setRecallSession((prev) =>
                      prev ? { ...prev, unveiled: !prev.unveiled } : null,
                    )
                  }
                  className="inline-flex items-center gap-1 rounded-full border px-3 py-1 text-[11.5px] font-medium hover:bg-black/5"
                  style={{ borderColor: "var(--wb-studio-pill-border)" }}
                >
                  {recallSession.unveiled ? <EyeOff size={12} /> : <Eye size={12} />}
                  <span>
                    {recallSession.unveiled ? t("Hide labels") : t("Reveal takeaways")}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setRecallSession(null);
                    director.replayFromStart();
                  }}
                  className="inline-flex items-center gap-1 rounded-full px-3 py-1 text-[11.5px] font-medium text-white"
                  style={{ background: "var(--wb-studio-fill)" }}
                >
                  <Play size={11.5} />
                  <span>{t("Hear tutor explain again")}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setRecallSession(null)}
                  aria-label={t("Close")}
                  className="inline-flex h-6 w-6 items-center justify-center rounded-full opacity-60 hover:opacity-100"
                >
                  <X size={13} />
                </button>
              </div>
            </div>

            {recallSession.unveiled && recallSession.card.takeaways.length > 0 ? (
              <ul className="space-y-1 rounded-xl bg-black/[0.03] px-3 py-2 text-[12px] leading-relaxed">
                {recallSession.card.takeaways.slice(0, 5).map((item, idx) => (
                  <li key={idx}>• {item}</li>
                ))}
              </ul>
            ) : null}

            {recallSession.gradedMessage ? (
              <div className="text-[12px] font-medium text-[#2F855A]">
                {recallSession.gradedMessage}
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[11.5px]">
                <span className="mr-1 opacity-65">{t("How well did you recall?")}</span>
                <button
                  type="button"
                  onClick={() => void handleGradeRecall("again")}
                  className="rounded-full border px-2.5 py-0.5 font-medium hover:bg-black/5"
                  style={{ borderColor: "var(--wb-studio-pill-border)" }}
                >
                  {t("Forgot (12h)")}
                </button>
                <button
                  type="button"
                  onClick={() => void handleGradeRecall("hard")}
                  className="rounded-full border px-2.5 py-0.5 font-medium hover:bg-black/5"
                  style={{ borderColor: "var(--wb-studio-pill-border)" }}
                >
                  {t("Fuzzy (1d)")}
                </button>
                <button
                  type="button"
                  onClick={() => void handleGradeRecall("good")}
                  className="rounded-full px-2.5 py-0.5 font-medium text-white"
                  style={{ background: "var(--wb-accent)" }}
                >
                  {t("Remembered")}
                </button>
                <button
                  type="button"
                  onClick={() => void handleGradeRecall("easy")}
                  className="rounded-full border px-2.5 py-0.5 font-medium hover:bg-black/5"
                  style={{ borderColor: "var(--wb-studio-pill-border)" }}
                >
                  {t("Effortless")}
                </button>
              </div>
            )}
          </div>
        ) : null}

        <WhiteboardReviewDrawer
          open={reviewDrawerOpen}
          onClose={() => setReviewDrawerOpen(false)}
          onStartRecall={(card) => loadReviewCardOntoStage(card, "recall")}
          onReplayCard={(card) => loadReviewCardOntoStage(card, "replay")}
          onCountChange={setDueReviewCount}
        />

        {/* Iconic Physical Bottom Aluminum Marker Tray */}
        <WhiteboardTray
          theme={sessionState.theme}
          toolMode={toolMode}
          selectedSlot={selectedSlot}
          aiActiveSlot={aiActiveSlot}
          studentStrokeCount={sessionState.studentStrokes.length}
          onSelectMarker={handleSelectMarker}
          onEraserClick={handleEraserClick}
        />

        {/* Floating Raise-Hand / Box-Select Ask Composer */}
        {askOpen ? (
          <form
            onSubmit={handleSubmitQuestion}
            className="mx-auto mt-3 flex w-full max-w-[660px] flex-col gap-1.5 rounded-2xl border px-3.5 py-2.5 shadow-lg"
            style={{
              background: "var(--wb-studio-pill-bg)",
              borderColor: "var(--wb-studio-pill-border)",
              color: "var(--wb-studio-ink)",
            }}
          >
            {pendingSelection ? (
              <div className="flex items-center justify-between text-[11.5px]">
                <span
                  className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 font-medium"
                  style={{
                    background: "color-mix(in srgb, var(--wb-accent) 14%, transparent)",
                    color: "var(--wb-accent)",
                  }}
                >
                  {pendingSelection.elementIds.length > 0
                    ? `${t("Selected region")} (${pendingSelection.elementIds.length})`
                    : t("Selected region")}
                </span>
                <button
                  type="button"
                  onClick={() => setPendingSelection(null)}
                  className="rounded-full p-0.5 opacity-60 hover:opacity-100"
                  aria-label={t("Close")}
                >
                  <X size={13} />
                </button>
              </div>
            ) : null}
            <div className="flex items-center gap-2">
              <input
                ref={askInputRef}
                type="text"
                value={askText}
                onChange={(e) => setAskText(e.target.value)}
                placeholder={t("Ask your tutor about this board...")}
                className="min-w-0 flex-1 bg-transparent text-[13.5px] outline-none placeholder:opacity-55"
                style={{ color: "var(--wb-studio-ink)" }}
              />
              <button
                type="button"
                onClick={() => setAskOpen(false)}
                className="inline-flex h-7 w-7 items-center justify-center rounded-full opacity-55 transition-opacity hover:opacity-100"
                aria-label={t("Close")}
              >
                <X size={14} />
              </button>
              <button
                type="submit"
                disabled={!askText.trim()}
                className="inline-flex h-8 w-8 items-center justify-center rounded-full transition-opacity disabled:opacity-35"
                style={{
                  background: "var(--wb-studio-fill)",
                  color: sessionState.theme === "chalkboard" ? "#141615" : "#ffffff",
                }}
                aria-label={t("Send")}
              >
                <ArrowUp size={15} strokeWidth={2.2} />
              </button>
            </div>
          </form>
        ) : null}

        {/* Exact Sitor Pure Loading Footer ("在规划这块板面…") OR 3-Tier Control Deck */}
        {isPureLoading ? (
          <div
            aria-live="polite"
            className="mt-7 flex h-[64px] items-center justify-center text-[14px] tracking-[0.04em]"
            style={{ color: "var(--wb-studio-muted)" }}
          >
            {t("Planning this board...")}
          </div>
        ) : (
          <WhiteboardControls
            beats={sessionState.beats}
            checkpoints={sessionState.checkpoints}
            snapshot={directorSnap}
            theme={sessionState.theme}
            toolMode={toolMode}
            showSubtitles={showSubtitles}
            soundEnabled={soundEnabled}
            studentStrokeCount={sessionState.studentStrokes.length}
            fullscreen={fullscreen}
            isClassroomMode={isClassroom}
            isPlanning={isPlanning}
            onPrevBeat={() => director.prevBeat()}
            onTogglePlay={() => director.togglePlay()}
            onNextBeat={() => director.nextBeat()}
            onReplay={() => director.replayFromStart()}
            onSetSpeed={(s) => director.setSpeed(s)}
            onTogglePaceMode={() =>
              director.setPaceMode(
                directorSnap.paceMode === "continuous" ? "step" : "continuous",
              )
            }
            onSeekBeat={(idx) => director.seekToBeat(idx, 1)}
            onToggleSubtitles={() => setShowSubtitles((v) => !v)}
            onToggleSound={() => setSoundEnabled((v) => !v)}
            onExportBoard={() => void handleExportBoard()}
            onTogglePen={handleTogglePen}
            onToggleBoxSelect={handleToggleBoxSelect}
            onToggleTheme={handleToggleTheme}
            onUndoStroke={handleUndoStroke}
            onToggleFullscreen={() => setFullscreen((prev) => !prev)}
            onRaiseHand={handleRaiseHand}
          />
        )}
      </div>
    </div>
  );

  if (fullscreen && mode !== "classroom" && typeof document !== "undefined") {
    return createPortal(
      <div className="fixed inset-0 z-[80] flex flex-col">{content}</div>,
      document.body,
    );
  }
  return content;
}
