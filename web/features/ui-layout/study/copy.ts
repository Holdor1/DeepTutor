import { useTranslation } from "react-i18next";

export type Copy = { zh: string; en: string };

/**
 * The study UI names things itself, so its copy never touches the shared
 * locale files: Chinese for a Chinese interface, English for every other.
 */
export function useCopy(): (copy: Copy) => string {
  const { i18n } = useTranslation();
  const zh = (i18n?.language ?? "").startsWith("zh");
  return (copy) => (zh ? copy.zh : copy.en);
}

export const KNOWLEDGE_TYPES: Record<string, Copy> = {
  concept: { zh: "概念理解", en: "Concept" },
  design: { zh: "设计应用", en: "Design" },
  memory: { zh: "记忆", en: "Memory" },
  procedure: { zh: "操作步骤", en: "Procedure" },
};
