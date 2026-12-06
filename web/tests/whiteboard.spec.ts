import { describe, expect, it } from "vitest";
import { BoardDirector } from "@/features/whiteboard/engine/BoardDirector";
import { fitRectToViewport, zoomAtScreenPoint } from "@/features/whiteboard/engine/camera";
import { buildBoardExportSvg } from "@/features/whiteboard/engine/export-board";
import { computeBoardLayout } from "@/features/whiteboard/engine/layout";
import { buildShapePaths, buildSketchPaths } from "@/features/whiteboard/engine/rough-renderer";
import { parseWhiteboardEvent } from "@/features/whiteboard/model/parse-whiteboard-event";
import type { WhiteboardBeatPayload, WhiteboardElement } from "@/features/whiteboard/model/types";
import { materializeElementsAtBeat } from "@/features/whiteboard/store/WhiteboardStore";

describe("Whiteboard protocol parser", () => {
  it("parses PROGRESS whiteboard_beat events and TOOL_RESULT whiteboard_patch", () => {
    const beatEv = parseWhiteboardEvent({
      type: "progress",
      metadata: {
        trace_kind: "whiteboard_beat",
        whiteboard: {
          board_id: "wb_1",
          revision: 1,
          beat_id: "b_1",
          beat_index: 0,
          ops: [{ op: "add", element: { kind: "node", id: "n1", label: "Browser" } }],
        },
      },
    });
    expect(beatEv?.kind).toBe("beat");
    if (beatEv?.kind === "beat") {
      expect(beatEv.payload.board_id).toBe("wb_1");
      expect(beatEv.payload.ops).toHaveLength(1);
    }

    const patchEv = parseWhiteboardEvent({
      type: "tool_result",
      metadata: {
        tool_metadata: {
          whiteboard_patch: {
            board_id: "wb_1",
            title: "HTTP",
            from_revision: 0,
            to_revision: 2,
          },
        },
      },
    });
    expect(patchEv?.kind).toBe("patch");
    if (patchEv?.kind === "patch") {
      expect(patchEv.payload.to_revision).toBe(2);
    }
  });
});

describe("Whiteboard layout anti-overlap & pinned stability", () => {
  it("lays out connected nodes with zero AABB overlap and keeps pinned nodes fixed", () => {
    const firstWave: WhiteboardElement[] = [
      { kind: "node", id: "n_a", label: "Browser", shape: "rect" },
      { kind: "node", id: "n_b", label: "Nginx Gateway", shape: "rect" },
      { kind: "edge", id: "e_1", from_id: "n_a", to_id: "n_b", label: "HTTPS" },
    ];
    const layout1 = computeBoardLayout(firstWave, "flow_lr");
    const rectA = layout1.rects.get("n_a")!;
    const rectB = layout1.rects.get("n_b")!;
    expect(rectA).toBeDefined();
    expect(rectB).toBeDefined();

    const overlapX = Math.min(rectA.x + rectA.w, rectB.x + rectB.w) - Math.max(rectA.x, rectB.x);
    const overlapY = Math.min(rectA.y + rectA.h, rectB.y + rectB.h) - Math.max(rectA.y, rectB.y);
    expect(overlapX > 0 && overlapY > 0).toBe(false);

    // Second wave appends a new node without moving pinned n_a / n_b
    const secondWave: WhiteboardElement[] = [
      ...firstWave,
      {
        kind: "callout",
        id: "c_1",
        title: "Tip",
        body: "Watch out for 502 if upstream port is closed.",
        placement: { relative_to: "n_b", position: "below" },
      },
    ];
    const layout2 = computeBoardLayout(secondWave, "flow_lr", layout1.rects);
    expect(layout2.rects.get("n_a")).toEqual(rectA);
    expect(layout2.rects.get("n_b")).toEqual(rectB);
    const rectC = layout2.rects.get("c_1")!;
    expect(rectC.y).toBeGreaterThanOrEqual(rectB.y + rectB.h);
  });
});

describe("Whiteboard store replay & BoardDirector", () => {
  it("materializes beats deterministically and supports seek/speed/camera", () => {
    const beats: WhiteboardBeatPayload[] = [
      {
        board_id: "wb_dir",
        revision: 1,
        beat_id: "b1",
        beat_index: 0,
        title: "Beat 1",
        narration: "First draw A.",
        duration_ms: 2000,
        ops: [{ op: "add", element: { kind: "node", id: "n1", label: "A" } }],
      },
      {
        board_id: "wb_dir",
        revision: 2,
        beat_id: "b2",
        beat_index: 1,
        title: "Beat 2",
        narration: "Then add B.",
        duration_ms: 2000,
        ops: [{ op: "add", element: { kind: "node", id: "n2", label: "B" } }],
      },
    ];

    expect(materializeElementsAtBeat(beats, 0).elements.map((e) => e.id)).toEqual(["n1"]);
    expect(materializeElementsAtBeat(beats, 1).elements.map((e) => e.id)).toEqual(["n1", "n2"]);

    const director = new BoardDirector();
    director.setBeats(beats);
    expect(director.getSnapshot().status).toBe("completed");
    expect(director.getSnapshot().activeBeatIndex).toBe(1);

    director.seekToBeat(0, 0.5);
    expect(director.getSnapshot().activeBeatIndex).toBe(0);
    expect(director.getSnapshot().activeSubtitle).toBe("First draw A.");

    director.setSpeed(1.5);
    expect(director.getSnapshot().speed).toBe(1.5);

    const cam = fitRectToViewport({ x: 0, y: 0, w: 600, h: 300 }, 800, 600);
    const zoomed = zoomAtScreenPoint(cam, 400, 300, cam.zoom * 1.2);
    expect(zoomed.zoom).toBeGreaterThan(cam.zoom);
    expect(director.getSnapshot().activeSubtitleProgress).toBeGreaterThan(0);
    director.destroy();
  });

  it("renders Sitor sketch waves, hatched sun, and normalized free_zone placement", () => {
    const elements: WhiteboardElement[] = [
      {
        kind: "text",
        id: "t1",
        text: "为什么天空是蓝的？",
        variant: "title",
        placement: { x: 50, y: 12 },
      },
      {
        kind: "node",
        id: "sun1",
        shape: "sun",
        tone: "amber",
        fill_style: "hachure",
        placement: { x: 16, y: 40, w: 14, h: 24 },
      },
      {
        kind: "sketch",
        id: "wave1",
        shape: "wave",
        tone: "red",
        wavelength: 8,
        amplitude: 1.8,
        points: [
          [22, 40],
          [55, 45],
          [85, 55],
        ],
      },
    ];
    const layout = computeBoardLayout(elements, "free_zone");
    expect(layout.bounds.w).toBeGreaterThanOrEqual(1000);
    const sunRect = layout.rects.get("sun1")!;
    expect(sunRect).toBeDefined();
    const sunPaths = buildShapePaths(elements[1], sunRect, "whiteboard", true);
    expect(sunPaths.length).toBeGreaterThanOrEqual(10); // circle + hachure + 9 rays
    const wavePaths = buildSketchPaths(elements[2], "whiteboard", true);
    expect(wavePaths).toHaveLength(1);
    expect(wavePaths[0].markerSlot).toBe("red");
  });

  it("lays out multi-layer architecture swimlanes, serpentine roadmaps, HD SVG export, and voice clock", () => {
    const archElements: WhiteboardElement[] = [
      { kind: "section", id: "layer_fe", title: "Frontend Layer", tone: "blue" },
      { kind: "section", id: "layer_api", title: "API Layer", tone: "green" },
      {
        kind: "node",
        id: "web_app",
        label: "Next.js Web",
        badge: "web",
        code_ref: "web:app/page.tsx",
        tone: "blue",
        placement: { group_id: "layer_fe" },
      },
      {
        kind: "node",
        id: "api_gw",
        label: "FastAPI Router",
        badge: "backend",
        code_ref: "api:routers/codebase.py:1",
        tone: "green",
        placement: { group_id: "layer_api" },
      },
      { kind: "edge", id: "e_fe_api", from_id: "web_app", to_id: "api_gw", label: "REST" },
    ];
    const archLayout = computeBoardLayout(archElements, "architecture");
    const feRect = archLayout.rects.get("layer_fe")!;
    const apiRect = archLayout.rects.get("layer_api")!;
    expect(apiRect.y).toBeGreaterThan(feRect.y + feRect.h);

    const exported = buildBoardExportSvg({
      elements: archElements,
      layout: "architecture",
      theme: "whiteboard",
      title: "Cross-Project Architecture",
    });
    expect(exported.svg).toContain("Next.js Web");
    expect(exported.svg).toContain("api:routers/codebase.py:1");
    expect(exported.width).toBeGreaterThanOrEqual(800);

    const roadmapElements: WhiteboardElement[] = [
      { kind: "node", id: "s1", label: "Entry Point", badge: "Stage 1" },
      { kind: "node", id: "s2", label: "Routing", badge: "Stage 2" },
      { kind: "node", id: "s3", label: "State Store", badge: "Stage 3" },
      { kind: "node", id: "s4", label: "Persistence", badge: "Stage 4" },
    ];
    const roadmapLayout = computeBoardLayout(roadmapElements, "roadmap");
    const r3 = roadmapLayout.rects.get("s3")!;
    const r4 = roadmapLayout.rects.get("s4")!;
    // Row 2 snakes right-to-left, so Stage 4 sits below Stage 3
    expect(r4.y).toBeGreaterThan(r3.y + r3.h);

    // Voice clock sync on BoardDirector
    const director = new BoardDirector();
    director.setBeats([
      {
        board_id: "wb_voice",
        revision: 1,
        beat_id: "vb1",
        beat_index: 0,
        narration: "Step one.",
        duration_ms: 4000,
        ops: [{ op: "add", element: { kind: "node", id: "vn1", label: "One" } }],
      },
      {
        board_id: "wb_voice",
        revision: 2,
        beat_id: "vb2",
        beat_index: 1,
        narration: "Step two.",
        duration_ms: 4000,
        ops: [{ op: "add", element: { kind: "node", id: "vn2", label: "Two" } }],
      },
    ]);
    director.replayFromStart();
    director.setVoiceClockBeat(0);
    director.syncVoiceBeatProgress(0, 0.5);
    expect(director.getElapsedMs()).toBe(2000);
    director.finishVoiceBeat(0);
    expect(director.getSnapshot().activeBeatIndex).toBe(1);

    // Interactive Sitor "Your turn" checkpoint gate pauses at revision 1 even in continuous mode
    director.replayFromStart();
    director.setCheckpointGateRevisions([1]);
    director.finishVoiceBeat(0);
    expect(director.getSnapshot().status).toBe("paused");
    expect(director.getSnapshot().activeBeatIndex).toBe(0);
    director.destroy();
  });
});
