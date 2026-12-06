"use client";

import { useEffect } from "react";

import type { SessionViewerPanelHandle } from "@/components/chat/home/SessionViewerPanel";
import { useGeogebraTabOpener } from "@/context/GeogebraTabContext";
import { useQuizFollowupController } from "@/context/QuizFollowupContext";
import { useWhiteboardTabOpener } from "@/context/WhiteboardTabContext";

/** Connect in-message Quiz/GeoGebra/Blackboard actions to a surface's shared viewer. */
export function ChatViewerBridges({
  viewerPanelRef,
}: {
  viewerPanelRef: React.MutableRefObject<SessionViewerPanelHandle | null>;
}) {
  const quiz = useQuizFollowupController();
  const geogebra = useGeogebraTabOpener();
  const whiteboard = useWhiteboardTabOpener();

  useEffect(() => {
    quiz.setOpenTabHandler((context) => {
      viewerPanelRef.current?.openQuizFollowupTab(context);
    });
    return () => quiz.setOpenTabHandler(null);
  }, [quiz, viewerPanelRef]);

  useEffect(() => {
    if (!geogebra) return;
    geogebra.setOpenHandler((payload) => {
      viewerPanelRef.current?.openGeogebraTab(payload);
    });
    return () => geogebra.setOpenHandler(null);
  }, [geogebra, viewerPanelRef]);

  useEffect(() => {
    if (!whiteboard) return;
    whiteboard.setOpenHandler((payload, options) => {
      viewerPanelRef.current?.openWhiteboardTab(payload, options);
    });
    return () => whiteboard.setOpenHandler(null);
  }, [whiteboard, viewerPanelRef]);

  return null;
}
