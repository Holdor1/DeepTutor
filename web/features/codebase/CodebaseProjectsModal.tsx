"use client";

import {
  FolderGit2,
  FolderPlus,
  Layers,
  Loader2,
  Map as MapIcon,
  Trash2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { apiFetch, apiUrl } from "@/lib/api";

export interface MountedCodebaseProject {
  id: string;
  name: string;
  path: string;
  description: string;
  stacks: string[];
  top_dirs: string[];
  manifests: string[];
  file_count: number;
  added_at: number;
}

interface CodebaseProjectsModalProps {
  open: boolean;
  onClose: () => void;
  onGenerateArchitecture?: (projects: MountedCodebaseProject[]) => void;
  onGenerateRoadmap?: (projects: MountedCodebaseProject[]) => void;
  onProjectsChanged?: (count: number) => void;
}

export default function CodebaseProjectsModal({
  open,
  onClose,
  onGenerateArchitecture,
  onGenerateRoadmap,
  onProjectsChanged,
}: CodebaseProjectsModalProps) {
  const { t } = useTranslation();
  const [projects, setProjects] = useState<MountedCodebaseProject[]>([]);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [pathInput, setPathInput] = useState("");
  const [nameInput, setNameInput] = useState("");
  const [descInput, setDescInput] = useState("");
  const [error, setError] = useState<string | null>(null);

  const loadProjects = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const resp = await apiFetch(apiUrl("/api/codebase/projects"));
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = (await resp.json()) as { projects?: MountedCodebaseProject[] };
      const list = data.projects ?? [];
      setProjects(list);
      onProjectsChanged?.(list.length);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [onProjectsChanged]);

  useEffect(() => {
    if (!open) return;
    void loadProjects();
  }, [open, loadProjects]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, onClose]);

  const handleMount = async (e: FormEvent) => {
    e.preventDefault();
    const trimmedPath = pathInput.trim();
    if (!trimmedPath) return;
    setSubmitting(true);
    setError(null);
    try {
      const resp = await apiFetch(apiUrl("/api/codebase/projects"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          path: trimmedPath,
          name: nameInput.trim() || undefined,
          description: descInput.trim() || "",
        }),
      });
      const body = (await resp.json().catch(() => ({}))) as {
        project?: MountedCodebaseProject;
        detail?: string;
      };
      if (!resp.ok) {
        throw new Error(body.detail || `HTTP ${resp.status}`);
      }
      setPathInput("");
      setNameInput("");
      setDescInput("");
      await loadProjects();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleRemove = async (id: string) => {
    setError(null);
    try {
      const resp = await apiFetch(
        apiUrl(`/api/codebase/projects/${encodeURIComponent(id)}`),
        { method: "DELETE" },
      );
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      await loadProjects();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[95] flex items-center justify-center p-4"
      style={{ background: "var(--overlay, rgba(28, 24, 22, 0.42))" }}
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t("Source code repositories")}
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[84vh] w-full max-w-[660px] flex-col overflow-hidden rounded-2xl border shadow-2xl"
        style={{
          background: "var(--popover)",
          borderColor: "var(--border)",
          color: "var(--popover-foreground)",
        }}
      >
        {/* Header */}
        <div
          className="flex items-center justify-between border-b px-5 py-4"
          style={{ borderColor: "var(--border)" }}
        >
          <div className="flex items-center gap-2.5">
            <span
              className="inline-flex h-9 w-9 items-center justify-center rounded-xl"
              style={{
                background: "color-mix(in srgb, var(--primary) 12%, transparent)",
                color: "var(--primary)",
              }}
            >
              <FolderGit2 size={18} strokeWidth={1.9} />
            </span>
            <div>
              <h2 className="font-serif text-[17px] font-semibold leading-tight">
                {t("Source code repositories")}
              </h2>
              <p className="mt-0.5 text-[12px]" style={{ color: "var(--muted-foreground)" }}>
                {t(
                  "Mount one or more local repositories (strictly read-only) so your tutor can inspect real code and draw cross-project architecture.",
                )}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("Close")}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg transition-colors hover:bg-[var(--accent)]"
          >
            <X size={16} />
          </button>
        </div>

        {/* Body */}
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {/* Mount new repo form */}
          <form
            onSubmit={handleMount}
            className="space-y-2.5 rounded-xl border p-3.5"
            style={{
              background: "color-mix(in srgb, var(--secondary) 65%, var(--card))",
              borderColor: "var(--border)",
            }}
          >
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <input
                type="text"
                value={pathInput}
                onChange={(e) => setPathInput(e.target.value)}
                placeholder={t("Local folder path (e.g. E:\\work\\my-service)")}
                className="sm:col-span-2 rounded-lg border px-3 py-2 text-[13px] outline-none focus:ring-2"
                style={{
                  background: "var(--card)",
                  borderColor: "var(--input)",
                  color: "var(--foreground)",
                }}
              />
              <input
                type="text"
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
                placeholder={t("Alias (optional)")}
                className="rounded-lg border px-3 py-2 text-[13px] outline-none focus:ring-2"
                style={{
                  background: "var(--card)",
                  borderColor: "var(--input)",
                  color: "var(--foreground)",
                }}
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={descInput}
                onChange={(e) => setDescInput(e.target.value)}
                placeholder={t("Role note (optional, e.g. API gateway or React web client)")}
                className="min-w-[200px] flex-1 rounded-lg border px-3 py-1.5 text-[12.5px] outline-none focus:ring-2"
                style={{
                  background: "var(--card)",
                  borderColor: "var(--input)",
                  color: "var(--foreground)",
                }}
              />
              <button
                type="submit"
                disabled={submitting || !pathInput.trim()}
                className="inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-[12.5px] font-medium transition-opacity disabled:opacity-45"
                style={{
                  background: "var(--primary)",
                  color: "var(--primary-foreground)",
                }}
              >
                {submitting ? (
                  <Loader2 size={13.5} className="animate-spin" />
                ) : (
                  <FolderPlus size={13.5} />
                )}
                <span>{t("Mount repository")}</span>
              </button>
            </div>
            {error ? (
              <div className="text-[12px]" style={{ color: "var(--destructive)" }}>
                {error}
              </div>
            ) : null}
          </form>

          {/* Mounted repositories list */}
          {loading ? (
            <div
              className="flex items-center justify-center gap-2 py-8 text-[13px]"
              style={{ color: "var(--muted-foreground)" }}
            >
              <Loader2 size={15} className="animate-spin" />
              <span>{t("Loading")}</span>
            </div>
          ) : projects.length === 0 ? (
            <div
              className="rounded-xl border border-dashed py-8 text-center text-[13px]"
              style={{
                borderColor: "var(--border)",
                color: "var(--muted-foreground)",
              }}
            >
              {t("No repositories mounted yet. Add one or more local folders above.")}
            </div>
          ) : (
            <div className="space-y-2.5">
              {projects.map((proj) => (
                <div
                  key={proj.id}
                  className="flex items-start justify-between gap-3 rounded-xl border p-3.5"
                  style={{
                    background: "var(--card)",
                    borderColor: "var(--border)",
                  }}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[14px] font-semibold">{proj.name}</span>
                      {proj.stacks.map((st) => (
                        <span
                          key={st}
                          className="rounded-full px-2 py-0.5 text-[10.5px] font-medium"
                          style={{
                            background: "color-mix(in srgb, var(--primary) 11%, transparent)",
                            color: "var(--primary)",
                          }}
                        >
                          {st}
                        </span>
                      ))}
                      <span
                        className="font-mono text-[11px]"
                        style={{ color: "var(--muted-foreground)" }}
                      >
                        ~{proj.file_count} {t("files")}
                      </span>
                    </div>
                    <div
                      className="mt-1 truncate font-mono text-[11.5px]"
                      style={{ color: "var(--muted-foreground)" }}
                    >
                      {proj.path}
                    </div>
                    {proj.description ? (
                      <div
                        className="mt-1 text-[12px]"
                        style={{ color: "var(--foreground)" }}
                      >
                        {proj.description}
                      </div>
                    ) : null}
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleRemove(proj.id)}
                    aria-label={t("Remove repository")}
                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg opacity-65 transition-colors hover:bg-[var(--accent)] hover:opacity-100"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Footer: One-click Cross-Project Architecture & Roadmap Launchers */}
        {projects.length > 0 ? (
          <div
            className="flex flex-wrap items-center justify-end gap-2.5 border-t px-5 py-3.5"
            style={{
              borderColor: "var(--border)",
              background: "color-mix(in srgb, var(--secondary) 45%, var(--popover))",
            }}
          >
            {onGenerateRoadmap ? (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onGenerateRoadmap(projects);
                }}
                className="inline-flex items-center gap-1.5 rounded-full border px-4 py-2 text-[12.5px] font-medium transition-colors hover:bg-[var(--accent)]"
                style={{
                  background: "var(--card)",
                  borderColor: "var(--border)",
                  color: "var(--foreground)",
                }}
              >
                <MapIcon size={14} style={{ color: "var(--primary)" }} />
                <span>{t("Draw learning roadmap")}</span>
              </button>
            ) : null}
            {onGenerateArchitecture ? (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onGenerateArchitecture(projects);
                }}
                className="inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-[12.5px] font-medium shadow-sm transition-opacity hover:opacity-95"
                style={{
                  background: "var(--primary)",
                  color: "var(--primary-foreground)",
                }}
              >
                <Layers size={14} />
                <span>{t("Draw cross-project architecture")}</span>
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}
