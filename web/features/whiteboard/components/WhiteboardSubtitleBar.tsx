"use client";

interface WhiteboardSubtitleBarProps {
  text: string;
  progress: number;
  visible: boolean;
}

/**
 * Sitor-style karaoke subtitle: spoken characters render in crisp ink while
 * upcoming characters remain soft warm grey, sitting cleanly below the board.
 */
export default function WhiteboardSubtitleBar({
  text,
  progress,
  visible,
}: WhiteboardSubtitleBarProps) {
  const trimmed = text.trim();
  if (!visible || !trimmed) {
    return <div className="min-w-0 flex-1" />;
  }

  const chars = Array.from(trimmed);
  const clamped = Math.max(0, Math.min(1, progress));
  const spokenCount =
    clamped >= 0.99 ? chars.length : Math.max(1, Math.round(chars.length * clamped));
  const spoken = chars.slice(0, spokenCount).join("");
  const upcoming = chars.slice(spokenCount).join("");

  return (
    <div
      aria-live="polite"
      className="min-w-0 flex-1 px-3 text-center text-[13.5px] leading-snug tracking-[0.01em]"
    >
      <span style={{ color: "var(--wb-studio-ink)" }}>{spoken}</span>
      {upcoming ? (
        <span style={{ color: "var(--wb-studio-subtle)" }}>{upcoming}</span>
      ) : null}
    </div>
  );
}
