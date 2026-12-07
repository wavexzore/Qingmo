import { isolateHistory } from "@codemirror/commands";
import type { EditorState, TransactionSpec } from "@codemirror/state";

import { applyBlockFormat, type BlockAction } from "./block";
import { applyInlineFormat, applyInlineUnwrapAll, applyLink, type InlineFormat } from "./inline";

export { isolateHistory };

/** Inline toggles that share the wrap/unwrap implementation. */
export const INLINE_COMMANDS: readonly InlineFormat[] = [
  "bold",
  "italic",
  "strike",
  "highlight",
  "inlineCode",
];

export type FormatCommand = InlineFormat | "link" | BlockAction;

/**
 * Single dispatcher for every format command. The desktop layer only resolves
 * a command id to this function, so no UI code owns algorithm branches.
 */
export function applyFormatCommand(
  state: EditorState,
  command: FormatCommand,
): TransactionSpec | null {
  if (command === "link") return applyLink(state);
  if (command === "clear") return applyClearFormat(state);
  if ((INLINE_COMMANDS as readonly string[]).includes(command)) {
    return applyInlineFormat(state, command as InlineFormat);
  }
  return applyBlockFormat(state, command as BlockAction);
}

/**
 * `format.clear`: block prefixes are removed first, then inline marks are
 * unwrapped on the intermediate document. Both transaction specs are composed
 * into one transaction, so the whole clear is one undo step.
 */
export function applyClearFormat(state: EditorState): TransactionSpec | null {
  const block = applyBlockFormat(state, "clear");
  const tr1 = state.update(block ?? {});
  const inline = applyInlineUnwrapAll(tr1.state);
  if (tr1.changes.empty && !inline) return null;
  const tr2 = inline ? tr1.state.update(inline) : null;
  return {
    changes: tr2 ? tr1.changes.compose(tr2.changes) : tr1.changes,
    selection: (tr2 ?? tr1).state.selection,
    annotations: [isolateHistory.of("full")],
    userEvent: "input.format",
  };
}
