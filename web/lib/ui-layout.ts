import { browserStorage } from "@/shared/storage";

/**
 * Which product UI the app renders.
 *
 * - `modern` — the dt-exp redesign, free to keep evolving.
 * - `study`  — a personal-fork navigation shell over modern's pages
 *              (features/ui-layout/study).
 *
 * A browser-local preference: it picks a presentation, never data, so it does
 * not belong in the account's interface.json.
 */
export type UiLayout = "modern" | "study";

export const UI_LAYOUTS: readonly UiLayout[] = ["modern", "study"];
export const DEFAULT_UI_LAYOUT: UiLayout = "modern";
export const UI_LAYOUT_STORAGE_KEY = "deeptutor.ui-layout";
export const UI_LAYOUT_EVENT = "deeptutor:ui-layout";
export const UI_LAYOUT_ATTRIBUTE = "data-ui-layout";
/**
 * The value on `<html data-ui-layout>` that modern.css keys its tokens on.
 * Every layout renders modern's pages, so it is the same for all of them;
 * `ThemeScript` paints it before hydration.
 */
export const UI_LAYOUT_CSS_VARIANT = "modern";

export function isUiLayout(value: unknown): value is UiLayout {
  return value === "modern" || value === "study";
}

export function readStoredUiLayout(): UiLayout {
  if (typeof window === "undefined") return DEFAULT_UI_LAYOUT;
  const stored = browserStorage.readRaw("local", UI_LAYOUT_STORAGE_KEY);
  return isUiLayout(stored) ? stored : DEFAULT_UI_LAYOUT;
}

export function writeStoredUiLayout(layout: UiLayout): void {
  if (typeof window === "undefined") return;
  browserStorage.writeRaw("local", UI_LAYOUT_STORAGE_KEY, layout);
  window.dispatchEvent(new CustomEvent(UI_LAYOUT_EVENT, { detail: { layout } }));
}
