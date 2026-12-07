import { useEffect } from "react";
import { useTranslation } from "react-i18next";

import { useAppServices } from "../../../app/AppServices";
import { useToast } from "../../../components/ToastHost";
import { commandRegistry } from "../../commands/CommandRegistry";
import type { EditorSession } from "../EditorSession";
import { buildFormatCommands, clearRegionCache } from "./formatCommands";

/** Registers the per-session format, link and clipboard commands. */
export function useFormatCommands(session: EditorSession): void {
  const { ipc } = useAppServices();
  const toast = useToast();
  const { t } = useTranslation(["commands", "editor"]);

  useEffect(() => {
    const disposables = buildFormatCommands({
      session,
      ipc,
      pushToast: (message) => toast.push(message),
      t: (key) => t(key),
    }).map((command) => commandRegistry.register(command));

    return () => {
      for (const disposable of disposables) disposable.dispose();
      // Do not retain the last EditorState (and its document) after closing.
      clearRegionCache();
    };
  }, [ipc, session, t, toast]);
}
