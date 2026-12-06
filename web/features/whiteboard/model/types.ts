export type WhiteboardTheme = "chalkboard" | "whiteboard";

export type LayoutMode =
  | "flow_tb"
  | "flow_lr"
  | "split_lr"
  | "grid_2x2"
  | "derivation_stack"
  | "radial"
  | "axes_2d"
  | "free_zone"
  | "architecture"
  | "roadmap";

export type Tone =
  | "neutral"
  | "blue"
  | "teal"
  | "green"
  | "amber"
  | "coral"
  | "purple"
  | "red";

export type ZoneName = "header" | "main" | "left" | "right" | "bottom" | "sidebar";
export type RelativePosition =
  | "below"
  | "right_of"
  | "left_of"
  | "above"
  | "inside"
  | "align_top";

export interface WhiteboardPlacement {
  zone?: ZoneName;
  group_id?: string | null;
  relative_to?: string | null;
  position?: RelativePosition | null;
  order?: number | null;
  x?: number | null;
  y?: number | null;
  w?: number | null;
  h?: number | null;
}

export interface PlotSeries {
  id: string;
  kind: "fn" | "points" | "vector" | "segment" | "area";
  expr?: string | null;
  coords?: [number, number][];
  label?: string | null;
  tone?: Tone;
}

export interface WhiteboardElement {
  kind:
    | "section"
    | "node"
    | "text"
    | "sketch"
    | "edge"
    | "formula"
    | "code_block"
    | "callout"
    | "table"
    | "bullet_list"
    | "axes_plot"
    | "highlight_ring";
  id: string;
  tone?: Tone;
  placement?: WhiteboardPlacement;
  // section
  title?: string | null;
  collapsed?: boolean;
  // node
  label?: string | null;
  sublabel?: string | null;
  badge?: string | null;
  code_ref?: string | null;
  shape?:
    | "rect"
    | "pill"
    | "diamond"
    | "circle"
    | "cylinder"
    | "sun"
    | "dot"
    | "cloud"
    | "curve"
    | "wave"
    | "line"
    | "polyline"
    | "ellipse"
    | "rays";
  fill_style?: "none" | "tint" | "hachure";
  // text (frameless handwritten lettering)
  text?: string;
  variant?:
    | "title"
    | "heading"
    | "label"
    | "caption"
    | "note"
    | "tip"
    | "warning"
    | "intuition"
    | "pitfall";
  align?: "left" | "center" | "right";
  // sketch (freehand curves, waves, arcs, polylines, rays)
  points?: [number, number][];
  wavelength?: number | null;
  amplitude?: number | null;
  stroke_width?: number | null;
  dashed?: boolean;
  // edge
  from_id?: string;
  to_id?: string;
  style?: "solid" | "dashed" | "curved";
  arrow?: "end" | "both" | "none";
  // formula
  latex?: string;
  steps?: string[];
  revealed_steps?: number | null;
  highlight_terms?: string[];
  // code_block
  language?: string;
  code?: string;
  highlight_lines?: number[];
  // callout
  body?: string;
  target_id?: string | null;
  // table
  headers?: string[];
  rows?: string[][];
  highlight_cells?: [number, number][];
  // bullet_list
  items?: string[];
  ordered?: boolean;
  // axes_plot
  x_range?: [number, number];
  y_range?: [number, number];
  x_label?: string | null;
  y_label?: string | null;
  series?: PlotSeries[];
  // highlight_ring
  target_ids?: string[];
  effect?: "ring" | "underline" | "bracket" | "pulse" | "dim_others";
  ephemeral?: boolean;
}

export interface WhiteboardOp {
  op:
    | "add"
    | "update"
    | "remove"
    | "reveal_formula_step"
    | "highlight"
    | "clear_ephemeral"
    | "focus";
  element?: WhiteboardElement;
  target_id?: string;
  target_ids?: string[];
  patch?: Record<string, unknown>;
  step_index?: number;
  effect?: "ring" | "underline" | "bracket" | "pulse" | "dim_others";
  tone?: Tone;
  label?: string;
  ephemeral?: boolean;
  zoom?: "fit" | "tight" | "overview";
  at_phrase?: string;
}

export interface SubtitleCue {
  text: string;
  start_ms: number;
  end_ms: number;
}

export interface OpTiming {
  op_index: number;
  start_ms: number;
  end_ms: number;
}

export interface WhiteboardBeatPayload {
  schema_version?: string;
  board_id: string;
  revision: number;
  beat_id: string;
  beat_index: number;
  total_beats?: number;
  title?: string;
  board_title?: string;
  layout?: LayoutMode;
  stroke_style?: "hand_drawn" | "clean";
  pace?: "slow" | "normal" | "fast";
  camera_focus?: string[];
  ops: WhiteboardOp[];
  narration?: string;
  subtitle_cues?: SubtitleCue[];
  op_timings?: OpTiming[];
  duration_ms?: number;
  audio_mode?: "audio" | "silent_estimated";
  audio_url?: string | null;
  replaced?: boolean;
}

export interface WhiteboardClearPayload {
  board_id: string;
  revision: number;
  beat_id: string;
  mode: "all" | "ephemeral" | "zone";
  zone?: ZoneName | null;
  checkpoint_id?: string | null;
}

export interface WhiteboardCheckpoint {
  checkpoint_id: string;
  board_id: string;
  revision: number;
  turn_id?: string;
  title: string;
  summary?: string;
  takeaways?: string[];
  question?: string;
  expected_concepts?: string[];
  created_at?: number;
}

export interface WhiteboardReviewCard {
  review_id: string;
  board_id: string;
  session_id: string;
  title: string;
  summary: string;
  takeaways: string[];
  layout: LayoutMode;
  theme: WhiteboardTheme;
  beats: WhiteboardBeatPayload[];
  interval_days: number;
  ease_factor: number;
  review_count: number;
  next_review_at: number;
  last_reviewed_at: number;
  created_at: number;
  updated_at: number;
  is_due: boolean;
}

export interface StudentStroke {
  stroke_id: string;
  color: string;
  width: number;
  points: [number, number][];
  created_at?: number;
}

export interface WhiteboardScene {
  schema_version?: string;
  board_id: string;
  title: string;
  layout: LayoutMode;
  revision: number;
  elements: WhiteboardElement[];
}

export type ParsedWhiteboardEvent =
  | { kind: "beat"; payload: WhiteboardBeatPayload }
  | { kind: "clear"; payload: WhiteboardClearPayload }
  | { kind: "checkpoint"; payload: WhiteboardCheckpoint }
  | {
      kind: "patch";
      payload: {
        board_id: string;
        title?: string;
        layout?: LayoutMode;
        from_revision: number;
        to_revision: number;
      };
    };

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface CameraState {
  x: number;
  y: number;
  zoom: number;
}

export type DirectorStatus = "idle" | "playing" | "paused" | "completed";

export interface ActivePenTip {
  x: number;
  y: number;
  color: string;
  markerSlot: "black" | "blue" | "red" | "green" | "orange";
}

export interface DirectorSnapshot {
  status: DirectorStatus;
  activeBeatIndex: number;
  totalBeats: number;
  beatProgress: number;
  speed: number;
  paceMode: "continuous" | "step";
  activeSubtitle: string;
  activeSubtitleProgress: number;
  cameraMode: "follow" | "free";
  camera: CameraState;
  activeTip: ActivePenTip | null;
}

export interface WhiteboardSelectionPayload {
  board_id: string;
  revision: number;
  element_ids: string[];
  bbox?: [number, number, number, number];
}

export interface WhiteboardInterruptPayload {
  board_id: string;
  revision: number;
  beat_id: string;
  elapsed_ms: number;
}

export interface WhiteboardTabPayload {
  boardId: string;
  title?: string;
  sessionKey?: string;
}
