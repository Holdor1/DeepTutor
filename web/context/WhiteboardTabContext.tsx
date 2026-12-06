"use client";

import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useMemo,
  useRef,
} from "react";
import type { WhiteboardTabPayload } from "@/features/whiteboard/model/types";

export interface WhiteboardTabController {
  openTab(payload: WhiteboardTabPayload, options?: { focus?: boolean }): void;
  setOpenHandler(
    handler:
      | ((payload: WhiteboardTabPayload, options?: { focus?: boolean }) => void)
      | null,
  ): void;
}

const WhiteboardTabCtx = createContext<WhiteboardTabController | null>(null);

export function WhiteboardTabProvider({ children }: { children: ReactNode }) {
  const handlerRef = useRef<
    ((payload: WhiteboardTabPayload, options?: { focus?: boolean }) => void) | null
  >(null);

  const openTab = useCallback(
    (payload: WhiteboardTabPayload, options?: { focus?: boolean }) => {
      handlerRef.current?.(payload, options);
    },
    [],
  );

  const setOpenHandler = useCallback(
    (
      handler:
        | ((payload: WhiteboardTabPayload, options?: { focus?: boolean }) => void)
        | null,
    ) => {
      handlerRef.current = handler;
    },
    [],
  );

  const controller = useMemo<WhiteboardTabController>(
    () => ({ openTab, setOpenHandler }),
    [openTab, setOpenHandler],
  );

  return (
    <WhiteboardTabCtx.Provider value={controller}>
      {children}
    </WhiteboardTabCtx.Provider>
  );
}

export function useWhiteboardTabOpener(): WhiteboardTabController | null {
  return useContext(WhiteboardTabCtx);
}
