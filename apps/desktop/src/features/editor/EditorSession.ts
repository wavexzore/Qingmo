import {
  StateEffect,
  type EditorState,
  type Extension,
  type TransactionSpec,
} from "@codemirror/state";
import { EditorView, type ViewUpdate } from "@codemirror/view";
import {
  createEditorState,
  editorOpenExternal,
  headingOutline,
  isolateHistory,
  OUTLINE_SCROLL_MARGIN,
  livePreview,
  minimapExtension,
  normalizeLineEndings,
  previewTierFor,
  readHeadingOutline,
  setEditorUiCopyEffect,
  setImageSrcResolverEffect,
  setModeEffect,
  setPlaceholderEffect,
  setReadOnlyEffect,
  setThemeEffect,
  setTypographyEffect,
  themeExtension,
  type EditorUiCopy,
  type HeadingOutlineState,
  type PreviewTier,
} from "@qingmo/editor-core";
import {
  DEFAULT_EDITOR_TYPOGRAPHY,
  editorTypographyEquals,
  normalizeEditorTypography,
  type EditorTypography,
  type FilePayload,
  type ReadOnlyReason,
  type SaveResult,
  type TextFormat,
} from "@qingmo/shared";

import type { SaveState } from "../../lib/save-state";

import { createImageSrcResolver } from "./session/resolve-image-src";

export const STATUS_THROTTLE_MS = 100;
export const UNTITLED_DOC_TOKEN = "untitled";
export const UNTITLED_DOC_ID = "untitled";

export interface EditorSelectionSnapshot {
  anchor: number;
  head: number;
}

export interface EditorCursorSnapshot {
  line: number;
  column: number;
}

/**
 * Metadata mirror. It is replaced when a save updates size/mtime or a reload
 * replaces the payload; the document body never lives here.
 */
export interface EditorMetadataSnapshot {
  /** Canonical path; P1 document identity. */
  docId: string;
  fileName: string;
  docToken: string;
  readOnly: boolean;
  readOnlyReason: ReadOnlyReason | null;
  format: TextFormat;
  hash: string;
  size: number;
  textUnits: number;
  mtimeMs: number;
}

/**
 * Metadata-only snapshot consumed by React. The document body deliberately
 * never appears here; `readText()` is the on-demand bridge to EditorState.
 */
export interface EditorSessionSnapshot extends EditorMetadataSnapshot {
  saveState: SaveState;
  /** Derived: saveState is neither clean nor readonly. */
  dirty: boolean;
  /** Preview tier derived from the current document length. */
  previewTier: PreviewTier;
  /** User preference; survives reloads and is independent of affordability. */
  livePreviewPreferred: boolean;
  /** Effective mode: preference AND tier !== "source". */
  livePreview: boolean;
  selection: EditorSelectionSnapshot;
  cursor: EditorCursorSnapshot;
  version: number;
}

export interface EditorSessionOptions {
  /** Extra CM6 extensions supplied by editor-core consumers. */
  extensions?: readonly Extension[];
  /** Overridable for tests; production uses STATUS_THROTTLE_MS. */
  statusThrottleMs?: number;
  /** Displayed by CM6 while an empty untitled document has no text. */
  placeholder?: string;
  /** Marks this session as an in-memory untitled document. */
  untitledTitle?: string;
  /** Initial Widget/block copy; the locale hook replaces it on changes. */
  uiCopy?: EditorUiCopy;
  /**
   * Overrides the default resolver, which maps document-relative sources to
   * asset-protocol URLs.
   */
  resolveImageSrc?: (src: string) => string;
  /** User preference for Live Preview; defaults to true. */
  previewPreference?: boolean;
  /**
   * Opens an external link in the OS browser. The editor never navigates the
   * webview itself; the desktop app supplies the `app_open_external` IPC call
   * and tests record the destination.
   */
  openExternal?: (href: string) => void;
  /**
   * Persisted selection restored before the first view exists. Clamped by
   * `createEditorState` against the normalized document length.
   */
  initialSelection?: EditorSelectionSnapshot;
  /** Initial text for a restored untitled draft; ignored for named files. */
  initialText?: string;
  /** Marks a restored untitled draft as dirty before the first edit. */
  initialDirty?: boolean;
  /**
   * Initial editor typography. Production relies on the default plus the
   * `useEditorTypography` layout effect; tests and reloads can pass it
   * explicitly so the very first state already carries the value.
   */
  typography?: EditorTypography;
}

function fileNameOf(path: string): string {
  return path.split(/[\\/]/).pop() || path;
}

function freezeFormat(format: TextFormat): TextFormat {
  return Object.freeze({
    encoding: format.encoding,
    hasBom: format.hasBom,
    eol: format.eol,
  });
}

function metadataOf(payload: FilePayload, untitledTitle?: string): EditorMetadataSnapshot {
  const untitled = untitledTitle !== undefined;
  return Object.freeze({
    docId: untitled ? UNTITLED_DOC_ID : payload.path,
    fileName: untitled ? (untitledTitle ?? "") : fileNameOf(payload.path),
    docToken: payload.docToken,
    readOnly: payload.readOnly,
    readOnlyReason: payload.readOnlyReason,
    format: freezeFormat(payload.format),
    hash: payload.hash,
    size: payload.size,
    textUnits: payload.textUnits,
    mtimeMs: payload.mtimeMs,
  });
}

function selectionOf(state: EditorState): EditorSelectionSnapshot {
  const selection = state.selection.main;
  return Object.freeze({ anchor: selection.anchor, head: selection.head });
}

function cursorAt(state: EditorState, position: number): EditorCursorSnapshot {
  const line = state.doc.lineAt(position);
  return Object.freeze({
    line: line.number,
    column: position - line.from + 1,
  });
}

function sameSelection(left: EditorSelectionSnapshot, right: EditorSelectionSnapshot): boolean {
  return left.anchor === right.anchor && left.head === right.head;
}

function sameCursor(left: EditorCursorSnapshot, right: EditorCursorSnapshot): boolean {
  return left.line === right.line && left.column === right.column;
}

const OUTLINE_SCROLL_MIN_MS = 120;
const OUTLINE_SCROLL_MAX_MS = 280;
const OUTLINE_SCROLL_MS_PER_PX = 0.08;
const OUTLINE_SCROLL_SETTLE_MS = 120;

/** Respect the OS setting and keep outline jumps instant for reduced motion. */
function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function easeInOutCubic(progress: number): number {
  return progress < 0.5 ? 4 * progress * progress * progress : 1 - (-2 * progress + 2) ** 3 / 2;
}

/**
 * Owns the single CM6 EditorState for one open document.
 *
 * T-010 attaches exactly one EditorView (via EditorHost) and routes its
 * transactions back into this store. The snapshot is immutable and contains no
 * document text, so React can never become a second source of truth.
 */
export class EditorSession {
  private docTokenValue: string;

  private readonly listeners = new Set<() => void>();
  private readonly statusListeners = new Set<() => void>();
  private readonly docChangedListeners = new Set<() => void>();
  private readonly payloadReplacedListeners = new Set<() => void>();
  private readonly outlineListeners = new Set<() => void>();
  private readonly baseExtensions: readonly Extension[];
  private readonly customImageResolver: boolean;
  private imageResolver: (src: string) => string;
  private readonly statusThrottleMs: number;
  private placeholder: string | undefined;
  private pendingPlaceholder: string | null = null;
  private uiCopy: EditorUiCopy | undefined;
  private pendingUiCopy: EditorUiCopy | null = null;
  private metadata: EditorMetadataSnapshot;
  private state: EditorState;
  private snapshot: EditorSessionSnapshot;
  private previewPreference: boolean;
  private modeAttached = false;
  private pendingModeSync = false;
  private modeSyncScheduled = false;
  private untitled: boolean;
  private theme: "light" | "dark" = "light";
  private themeApplied = false;
  private typography: EditorTypography;
  private pendingTypography: EditorTypography | null = null;
  private view: EditorView | null = null;
  private compositionCleanup: (() => void) | null = null;
  /** Format edits deferred until the active IME composition ends. */
  private pendingEdits: Array<TransactionSpec | ((state: EditorState) => TransactionSpec | null)> =
    [];
  private pendingSelection: number | null = null;
  private statusTimer: ReturnType<typeof setTimeout> | null = null;
  private outlineTimer: ReturnType<typeof setTimeout> | null = null;
  private scrollFrame: number | null = null;
  private scrollCleanup: (() => void) | null = null;
  private scrollGeneration = 0;
  private attachmentId = 0;
  private disposed = false;

  private constructor(payload: FilePayload, options: EditorSessionOptions) {
    this.docTokenValue = payload.docToken;
    this.statusThrottleMs = options.statusThrottleMs ?? STATUS_THROTTLE_MS;
    // The open-link gesture needs a host port even before the first view
    // exists, so the facet travels with the state rather than the DOM.
    this.customImageResolver = options.resolveImageSrc !== undefined;
    this.imageResolver = options.resolveImageSrc ?? createImageSrcResolver(payload.path);
    this.baseExtensions = [
      ...(options.extensions ?? []),
      editorOpenExternal.of({ open: options.openExternal ?? (() => undefined) }),
      minimapExtension(),
    ];
    this.placeholder = options.placeholder;
    this.uiCopy = options.uiCopy;
    this.untitled = options.untitledTitle !== undefined;
    this.previewPreference = options.previewPreference ?? true;
    this.typography = normalizeEditorTypography(options.typography ?? DEFAULT_EDITOR_TYPOGRAPHY);

    // `createEditorState` normalizes line endings, so derive the tier from the
    // normalized length in the same way the factory does.
    const tier = previewTierFor(normalizeLineEndings(payload.text).length);
    const effective = this.previewPreference && tier !== "source";
    const state = createEditorState({
      doc: payload.text,
      readOnly: payload.readOnly,
      extraExtensions: this.baseExtensions,
      imageSrcResolver: this.imageResolver,
      previewEnabled: effective,
      typography: this.typography,
      ...(options.initialSelection ? { selection: options.initialSelection } : {}),
      ...(this.placeholder !== undefined ? { placeholder: this.placeholder } : {}),
      ...(this.uiCopy !== undefined ? { uiCopy: this.uiCopy } : {}),
    });
    this.state = state;
    this.modeAttached = effective;

    const selection = selectionOf(this.state);
    const initialDirty = options.initialDirty === true && !payload.readOnly;
    const saveState: SaveState = payload.readOnly ? "readonly" : initialDirty ? "dirty" : "clean";
    this.metadata = metadataOf(payload, options.untitledTitle);

    this.snapshot = Object.freeze({
      ...this.metadata,
      saveState,
      dirty: initialDirty,
      previewTier: tier,
      livePreviewPreferred: this.previewPreference,
      livePreview: effective,
      selection,
      cursor: cursorAt(this.state, selection.head),
      version: 0,
    });
  }

  static create(payload: FilePayload, options: EditorSessionOptions = {}): EditorSession {
    return new EditorSession(payload, options);
  }

  /** Creates the in-memory document shown on startup, before any path exists. */
  static createUntitled(
    title: string,
    options: Omit<EditorSessionOptions, "untitledTitle"> = {},
  ): EditorSession {
    const text = options.initialText ?? "";
    return new EditorSession(
      {
        docToken: UNTITLED_DOC_TOKEN,
        path: "",
        text,
        format: { encoding: "utf8", hasBom: false, eol: "lf" },
        mixedEol: false,
        hash: "",
        size: new TextEncoder().encode(text).length,
        // UTF-16 code units, matching JavaScript `String.length`.
        textUnits: text.length,
        mtimeMs: 0,
        readOnly: false,
        readOnlyReason: null,
      },
      { ...options, untitledTitle: title },
    );
  }

  get docToken(): string {
    return this.docTokenValue;
  }

  get isUntitled(): boolean {
    return this.untitled;
  }

  /** The only place the document body can be read; save reads it on demand. */
  readText(): string {
    return this.currentState.doc.toString();
  }

  get editorState(): EditorState {
    return this.currentState;
  }

  get attachedView(): EditorView | null {
    return this.view;
  }

  getMetadataSnapshot = (): EditorMetadataSnapshot => this.metadata;

  /**
   * Mirrors successful save metadata for the status bar. The hash remains
   * informational: every save still sends only docToken/text and lets Rust
   * compare against its own base hash.
   */
  applySaveResult(result: SaveResult): void {
    if (this.disposed) {
      return;
    }
    const metadata: EditorMetadataSnapshot = Object.freeze({
      ...this.metadata,
      hash: result.hash,
      size: result.size,
      mtimeMs: result.mtimeMs,
      textUnits: this.currentState.doc.length,
    });
    this.metadata = metadata;
    this.snapshot = Object.freeze({
      ...this.snapshot,
      ...metadata,
    });
  }

  /**
   * Applies an external rename to the open document. The token is unchanged;
   * only the path-derived metadata and the relative image resolver move.
   */
  relocate(path: string): void {
    if (this.disposed || this.untitled || path.length === 0) {
      return;
    }
    if (path === this.metadata.docId) {
      return;
    }
    this.metadata = Object.freeze({
      ...this.metadata,
      docId: path,
      fileName: fileNameOf(path),
    });
    this.snapshot = Object.freeze({
      ...this.snapshot,
      ...this.metadata,
      version: this.snapshot.version + 1,
    });
    this.applyImageResolver(path);
    for (const listener of [...this.listeners]) {
      listener();
    }
    this.flushStatus();
  }

  /**
   * Binds an untitled session to the file created by native Save As without
   * rebuilding EditorState, so text, selection and undo history survive.
   */
  adoptSavedAs(payload: FilePayload): void {
    if (this.disposed) {
      return;
    }
    if (!this.untitled) {
      throw new Error("only an untitled session can adopt a saved path");
    }
    if (payload.path.length === 0) {
      throw new Error("save-as returned an empty path");
    }

    this.docTokenValue = payload.docToken;
    this.untitled = false;
    this.metadata = metadataOf(payload);
    this.applyImageResolver(payload.path);

    if (payload.readOnly) {
      const effect = setReadOnlyEffect(true);
      if (this.view) {
        this.view.dispatch({ effects: effect });
      } else {
        this.state = this.state.update({ effects: effect }).state;
      }
    }

    const current = this.currentState;
    const selection = selectionOf(current);
    this.snapshot = Object.freeze({
      ...this.snapshot,
      ...this.metadata,
      saveState: payload.readOnly ? "readonly" : "clean",
      dirty: false,
      textUnits: current.doc.length,
      selection,
      cursor: cursorAt(current, selection.head),
      version: this.snapshot.version + 1,
    });

    for (const listener of [...this.listeners]) {
      listener();
    }
    this.flushStatus();
  }

  /**
   * Replaces the document-relative resolver and lets the view rebuild the
   * affected decorations. A host-supplied resolver stays in charge.
   */
  private applyImageResolver(path: string): void {
    if (this.customImageResolver) {
      return;
    }
    this.imageResolver = createImageSrcResolver(path);
    const effect = setImageSrcResolverEffect(this.imageResolver);
    if (this.view) {
      this.view.dispatch({ effects: effect });
    } else {
      this.state = this.state.update({ effects: effect }).state;
    }
  }

  /**
   * Rebuilds the state from a reloaded payload. A fresh EditorState also
   * clears undo history, which is the required conflict-reload semantic.
   */
  replacePayload(payload: FilePayload): void {
    if (this.disposed) {
      return;
    }
    if (payload.docToken !== this.docToken) {
      throw new Error("reload returned a different docToken");
    }
    this.pendingEdits = [];
    this.pendingSelection = null;
    if (!this.customImageResolver && payload.path !== this.metadata.docId) {
      this.imageResolver = createImageSrcResolver(payload.path);
    }

    const tier = previewTierFor(normalizeLineEndings(payload.text).length);
    const effective = this.previewPreference && tier !== "source";
    let state = createEditorState({
      doc: payload.text,
      readOnly: payload.readOnly,
      extraExtensions: this.baseExtensions,
      imageSrcResolver: this.imageResolver,
      previewEnabled: effective,
      typography: this.typography,
      ...(this.placeholder !== undefined ? { placeholder: this.placeholder } : {}),
      ...(this.uiCopy !== undefined ? { uiCopy: this.uiCopy } : {}),
    });
    if (this.themeApplied) {
      state = state.update({ effects: setThemeEffect(themeExtension(this.theme)) }).state;
    }
    // A watcher-driven reload should not throw the reader back to the top of
    // the document; clamp the previous cursor into the new text.
    const previous = this.snapshot.selection;
    state = state.update({
      selection: {
        anchor: Math.min(previous.anchor, state.doc.length),
        head: Math.min(previous.head, state.doc.length),
      },
    }).state;
    // A reload must not reset the user's preview preference; only the tier
    // and the effective mode are re-derived.
    this.modeAttached = effective;
    // The fresh state already installs `this.typography`; any deferred IME
    // dispatch is obsolete now.
    this.pendingTypography = null;
    this.metadata = metadataOf(payload);

    if (this.view) {
      this.view.setState(state);
      this.attachUpdateListener(this.view);
    } else {
      this.state = state;
    }

    const current = this.currentState;
    const selection = selectionOf(current);
    this.snapshot = Object.freeze({
      ...this.metadata,
      saveState: payload.readOnly ? "readonly" : "clean",
      dirty: false,
      previewTier: tier,
      livePreviewPreferred: this.previewPreference,
      livePreview: effective,
      selection,
      cursor: cursorAt(current, selection.head),
      version: this.snapshot.version + 1,
    });

    for (const listener of [...this.listeners]) {
      listener();
    }
    for (const listener of [...this.payloadReplacedListeners]) {
      listener();
    }
    this.flushStatus();
    this.flushOutlineNotify();
  }

  /**
   * Attaches the single view created by EditorHost. A second attach without a
   * detach is a programming error, so it fails loudly rather than silently
   * creating two update listeners.
   */
  attach(view: EditorView): () => void {
    if (this.disposed) {
      return () => undefined;
    }
    if (this.view) {
      throw new Error("EditorSession already has an attached EditorView");
    }
    this.attachCompositionListener(view);
    this.attachUpdateListener(view);
    return () => this.detach(view);
  }

  detach(view?: EditorView): void {
    if (view && this.view !== view) {
      return;
    }
    this.attachmentId += 1;
    this.cancelScrollAnimation();
    this.compositionCleanup?.();
    this.pendingEdits = [];
    this.pendingSelection = null;
    this.view = null;
  }

  /**
   * T-011 pushes SaveCoordinator state through this method; it is not stored
   * as a second independent dirty flag.
   */
  setSaveState(next: SaveState): void {
    if (this.disposed) {
      return;
    }
    const effective: SaveState = this.snapshot.readOnly ? "readonly" : next;
    if (effective === this.snapshot.saveState) {
      return;
    }
    this.publish({ saveState: effective }, true);
  }

  /**
   * Reconfigures the existing mode compartment. It never rebuilds the view or
   * touches the document, so undo history and selection survive. Source-tier
   * documents cannot enable preview; shrinking below the boundary restores
   * the user's preference automatically through `handleUpdate`.
   */
  toggleLivePreview(): boolean {
    if (this.disposed) {
      return this.snapshot.livePreview;
    }
    const tier = previewTierFor(this.currentState.doc.length);
    if (tier === "source") {
      return false;
    }

    this.previewPreference = !this.previewPreference;
    const effective = this.previewPreference;
    this.modeAttached = effective;
    const effect = setModeEffect(effective ? livePreview() : []);
    if (this.view) {
      this.view.dispatch({ effects: effect });
    } else {
      this.state = this.state.update({ effects: effect }).state;
    }
    this.publish(
      {
        previewTier: tier,
        livePreviewPreferred: this.previewPreference,
        livePreview: effective,
      },
      true,
    );
    return effective;
  }

  /**
   * Reconfigures only the theme compartment. The view identity, document,
   * selection and undo history all survive; `replacePayload` reapplies the
   * current theme because a fresh EditorState starts with the default light
   * theme.
   */
  applyTheme(theme: "light" | "dark"): void {
    if (this.disposed || (this.themeApplied && this.theme === theme)) {
      return;
    }
    this.theme = theme;
    this.themeApplied = true;
    const effect = setThemeEffect(themeExtension(theme));
    if (this.view) {
      this.view.dispatch({ effects: effect });
    } else {
      this.state = this.state.update({ effects: effect }).state;
    }
  }

  /**
   * Reconfigures only the typography compartment. The view identity, document,
   * selection and undo history survive. Equal values are a no-op so a store
   * notification cannot trigger a needless CM6 content measurement.
   */
  applyTypography(next: EditorTypography): void {
    if (this.disposed) {
      return;
    }
    const normalized = normalizeEditorTypography(next);
    if (editorTypographyEquals(normalized, this.typography) && this.pendingTypography === null) {
      return;
    }
    this.typography = normalized;
    this.pendingTypography = normalized;
    this.flushTypography();
  }

  getTypography(): EditorTypography {
    return this.typography;
  }

  /**
   * Reconfigures the placeholder compartment for an untitled draft. Named
   * documents never show a hint, so they ignore this call. While an IME
   * composition is active the effect is deferred to `compositionend`; the
   * document, selection and undo history are untouched either way.
   */
  applyPlaceholder(text: string): void {
    if (this.disposed || !this.untitled) {
      return;
    }
    if (this.placeholder === text && this.pendingPlaceholder === null) {
      return;
    }
    this.placeholder = text;
    this.pendingPlaceholder = text;
    this.flushPlaceholder();
  }

  /**
   * Swaps the Widget/block copy in place. Like the placeholder, the effect is
   * deferred while an IME composition is active, and the document, selection
   * and undo history are untouched.
   */
  applyUiCopy(copy: EditorUiCopy): void {
    if (this.disposed || this.uiCopy?.version === copy.version) {
      return;
    }
    this.uiCopy = copy;
    this.pendingUiCopy = copy;
    this.flushUiCopy();
  }

  /**
   * Renames the in-memory untitled draft without touching `docId`/`docToken`.
   * The status bar reads `fileName` from the same immutable snapshot.
   */
  applyUntitledTitle(title: string): void {
    if (this.disposed || !this.untitled || this.metadata.fileName === title) {
      return;
    }
    this.metadata = Object.freeze({ ...this.metadata, fileName: title });
    this.publish({ fileName: title });
  }

  /**
   * Single formatting seam. Read-only is double-guarded (snapshot and state),
   * IME compositions queue the builder, and every write is its own undo step.
   */
  edit(spec: TransactionSpec | ((state: EditorState) => TransactionSpec | null)): boolean {
    if (this.disposed || this.snapshot.readOnly || this.currentState.readOnly) {
      return false;
    }
    if (this.view?.composing) {
      this.pendingEdits.push(spec);
      return true;
    }
    return this.applyEdit(spec);
  }

  /**
   * Prepares the caret for a context menu without writing. A non-empty
   * selection containing `pos` stays untouched; otherwise the selection
   * collapses to the pointer. IME compositions defer the move.
   */
  selectForContextMenu(pos: number): void {
    if (this.disposed || !this.view) {
      return;
    }
    if (this.view.composing) {
      this.pendingSelection = pos;
      return;
    }
    this.applySelection(pos);
  }

  private applyEdit(
    spec: TransactionSpec | ((state: EditorState) => TransactionSpec | null),
  ): boolean {
    const current = this.currentState;
    const built = typeof spec === "function" ? spec(current) : spec;
    if (!built) return false;
    const extraAnnotations = built.annotations
      ? Array.isArray(built.annotations)
        ? built.annotations
        : [built.annotations]
      : [];
    const transaction = current.update({
      ...built,
      userEvent: built.userEvent ?? "input.format",
      annotations: [isolateHistory.of("full"), ...extraAnnotations],
    });
    if (this.view) {
      this.view.dispatch(transaction);
    } else {
      this.commitState(transaction);
    }
    return true;
  }

  private applySelection(pos: number): void {
    const state = this.currentState;
    const clamped = Math.max(0, Math.min(pos, state.doc.length));
    const inside = state.selection.ranges.some(
      (range) => !range.empty && clamped >= range.from && clamped < range.to,
    );
    if (inside) return;
    this.view?.dispatch(state.update({ selection: { anchor: clamped } }));
  }

  private flushPendingInput(): void {
    const edits = this.pendingEdits;
    this.pendingEdits = [];
    for (const spec of edits) {
      // One stale queued command must not swallow the rest of the batch.
      try {
        this.applyEdit(spec);
      } catch (error) {
        // The follow-up selection/flush below still runs.
        console.error("Queued editor edit failed", error);
      }
    }
    const selection = this.pendingSelection;
    this.pendingSelection = null;
    if (selection !== null) {
      this.applySelection(selection);
    }
  }

  private commitState(transaction: ReturnType<EditorState["update"]>): void {
    this.state = transaction.state;
    const selection = selectionOf(this.state);
    const cursor = cursorAt(this.state, selection.head);
    const tier = previewTierFor(this.state.doc.length);
    const effective = this.previewPreference && tier !== "source";
    if (effective !== this.modeAttached) {
      this.requestModeSync();
    }
    this.publish(
      {
        saveState: this.snapshot.readOnly ? this.snapshot.saveState : "dirty",
        selection,
        cursor,
        previewTier: tier,
        livePreviewPreferred: this.previewPreference,
        livePreview: effective,
      },
      true,
    );
    for (const listener of [...this.docChangedListeners]) {
      listener();
    }
  }

  /**
   * Replaces the whole document with generated text in one transaction, marks
   * it dirty and notifies the journal. One `Mod+Z` undoes the entire insertion.
   * Works without an attached view.
   */
  insertDocumentText(markdown: string): void {
    if (this.disposed) {
      throw new Error("editor session is disposed");
    }
    // Delegates so read-only, IME and undo isolation stay identical to every
    // other write. The builder recomputes the end during a deferred flush, so
    // IME text inserted in between cannot leave a tail behind.
    this.edit((state) => ({
      changes: { from: 0, to: state.doc.length, insert: markdown },
      selection: { anchor: 0 },
    }));
  }

  /** SaveCoordinator subscribes here; the session never imports it. */
  onDocChanged(listener: () => void): () => void {
    if (this.disposed) {
      return () => undefined;
    }
    this.docChangedListeners.add(listener);
    return () => {
      this.docChangedListeners.delete(listener);
    };
  }

  /**
   * Fires when `replacePayload` swaps the whole state (watcher reload or a
   * read-only rerender). Unlike `onDocChanged` it also covers identical text,
   * where the old rect/state object is still stale.
   */
  onPayloadReplaced(listener: () => void): () => void {
    if (this.disposed) {
      return () => undefined;
    }
    this.payloadReplacedListeners.add(listener);
    return () => {
      this.payloadReplacedListeners.delete(listener);
    };
  }

  subscribe = (listener: () => void): (() => void) => {
    if (this.disposed) {
      return () => undefined;
    }
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /**
   * Status-bar subscription: cursor/selection notifications are trailing
   * throttled, while save-state changes flush immediately.
   */
  subscribeStatus = (listener: () => void): (() => void) => {
    if (this.disposed) {
      return () => undefined;
    }
    this.statusListeners.add(listener);
    return () => {
      this.statusListeners.delete(listener);
    };
  };

  getOutlineSnapshot = (): HeadingOutlineState => readHeadingOutline(this.currentState);

  /** Independent subscription so heading text never enters the metadata snapshot. */
  subscribeOutline = (listener: () => void): (() => void) => {
    if (this.disposed) {
      return () => undefined;
    }
    this.outlineListeners.add(listener);
    return () => {
      this.outlineListeners.delete(listener);
    };
  };

  /**
   * Moves the editor selection without changing the document. The selection
   * lands immediately; the viewport then eases toward the heading so a long
   * jump reads as navigation instead of a hard cut.
   */
  revealPosition(position: number): boolean {
    if (this.disposed || !Number.isFinite(position)) {
      return false;
    }
    const pos = Math.min(this.currentState.doc.length, Math.max(0, Math.trunc(position)));
    if (this.view) {
      this.view.dispatch({ selection: { anchor: pos } });
      this.view.focus();
      this.scrollToPosition(this.view, pos);
    } else {
      this.state = this.state.update({ selection: { anchor: pos } }).state;
      this.publish({
        selection: selectionOf(this.state),
        cursor: cursorAt(this.state, pos),
      });
    }
    return true;
  }

  private scrollToPosition(view: EditorView, position: number): void {
    this.cancelScrollAnimation();
    const generation = this.scrollGeneration;
    const scroller = view.scrollDOM;
    const maxScroll = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
    if (maxScroll <= 0) {
      return;
    }

    // `lineBlockAt` coordinates start below the content padding, while
    // `scrollTop` includes it. Add the padding so the estimate lands on the
    // heading instead of ~28px above it.
    const target = Math.min(
      maxScroll,
      Math.max(
        0,
        view.lineBlockAt(position).top + view.documentPadding.top - OUTLINE_SCROLL_MARGIN,
      ),
    );
    const start = scroller.scrollTop;
    const delta = target - start;
    if (
      Math.abs(delta) < 1 ||
      prefersReducedMotion() ||
      typeof requestAnimationFrame !== "function"
    ) {
      view.dispatch({
        effects: EditorView.scrollIntoView(position, {
          y: "start",
          yMargin: OUTLINE_SCROLL_MARGIN,
        }),
      });
      return;
    }

    const duration = Math.min(
      OUTLINE_SCROLL_MAX_MS,
      OUTLINE_SCROLL_MIN_MS + Math.abs(delta) * OUTLINE_SCROLL_MS_PER_PX,
    );
    this.attachScrollCancelListeners(scroller);
    this.animateScroll(view, start, target, duration, generation, () => {
      // Wait one frame so CM6 has processed the final scroll event and
      // rendered the target line before reading its exact text rectangle.
      this.scrollFrame = requestAnimationFrame(() => {
        this.scrollFrame = null;
        this.settleScroll(view, position, generation);
      });
    });
  }

  private settleScroll(view: EditorView, position: number, generation: number): void {
    if (generation !== this.scrollGeneration || this.disposed || this.view !== view) {
      return;
    }
    view.requestMeasure({
      key: "outline-scroll",
      read: (current) => {
        if (generation !== this.scrollGeneration || this.disposed || this.view !== current) {
          return null;
        }
        return current.coordsAtPos(position);
      },
      write: (rect, current) => {
        if (generation !== this.scrollGeneration || this.disposed || this.view !== current) {
          return;
        }
        if (!rect) {
          this.scrollCleanup?.();
          current.dispatch({
            effects: EditorView.scrollIntoView(position, {
              y: "start",
              yMargin: OUTLINE_SCROLL_MARGIN,
            }),
          });
          return;
        }

        const targetTop = current.scrollDOM.getBoundingClientRect().top + OUTLINE_SCROLL_MARGIN;
        const correction = rect.top - targetTop;
        const from = current.scrollDOM.scrollTop;
        if (Math.abs(correction) <= 0.5) {
          this.scrollCleanup?.();
          return;
        }

        const limit = Math.max(0, current.scrollDOM.scrollHeight - current.scrollDOM.clientHeight);
        const to = Math.min(limit, Math.max(0, from + correction));
        this.animateScroll(current, from, to, OUTLINE_SCROLL_SETTLE_MS, generation, () => {
          this.scrollCleanup?.();
        });
      },
    });
  }

  private animateScroll(
    view: EditorView,
    from: number,
    to: number,
    duration: number,
    generation: number,
    done: () => void,
  ): void {
    const scroller = view.scrollDOM;
    const startedAt = performance.now();
    const delta = to - from;
    const step = (now: number) => {
      if (generation !== this.scrollGeneration) {
        return;
      }
      if (this.disposed || this.view !== view) {
        this.cancelScrollAnimation();
        return;
      }
      const progress = Math.min(1, (now - startedAt) / duration);
      scroller.scrollTop = from + delta * easeInOutCubic(progress);
      if (progress < 1) {
        this.scrollFrame = requestAnimationFrame(step);
        return;
      }
      this.scrollFrame = null;
      done();
    };
    this.scrollFrame = requestAnimationFrame(step);
  }

  private attachScrollCancelListeners(scroller: HTMLElement): void {
    const cancelOnInput = () => this.cancelScrollAnimation();
    scroller.addEventListener("wheel", cancelOnInput, { passive: true });
    scroller.addEventListener("touchstart", cancelOnInput, { passive: true });
    scroller.addEventListener("pointerdown", cancelOnInput);
    this.scrollCleanup = () => {
      scroller.removeEventListener("wheel", cancelOnInput);
      scroller.removeEventListener("touchstart", cancelOnInput);
      scroller.removeEventListener("pointerdown", cancelOnInput);
      this.scrollCleanup = null;
    };
  }

  private cancelScrollAnimation(): void {
    if (this.scrollFrame !== null) {
      if (typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(this.scrollFrame);
      }
      this.scrollFrame = null;
    }
    this.scrollCleanup?.();
    this.scrollGeneration += 1;
  }

  focusEditor(): boolean {
    if (this.disposed) {
      return false;
    }
    this.view?.focus();
    return this.view !== null;
  }

  flushOutlineNotify(): void {
    if (this.outlineTimer !== null) {
      clearTimeout(this.outlineTimer);
      this.outlineTimer = null;
    }
    for (const listener of [...this.outlineListeners]) {
      listener();
    }
  }

  flushStatus(): void {
    if (this.statusTimer !== null) {
      clearTimeout(this.statusTimer);
      this.statusTimer = null;
    }
    for (const listener of [...this.statusListeners]) {
      listener();
    }
  }

  getSnapshot = (): EditorSessionSnapshot => this.snapshot;

  dispose(): void {
    this.disposed = true;
    this.attachmentId += 1;
    this.cancelScrollAnimation();
    if (this.statusTimer !== null) {
      clearTimeout(this.statusTimer);
      this.statusTimer = null;
    }
    if (this.outlineTimer !== null) {
      clearTimeout(this.outlineTimer);
      this.outlineTimer = null;
    }
    this.compositionCleanup?.();
    this.pendingPlaceholder = null;
    this.pendingUiCopy = null;
    this.pendingTypography = null;
    this.pendingModeSync = false;
    this.modeSyncScheduled = false;
    this.pendingEdits = [];
    this.pendingSelection = null;
    this.listeners.clear();
    this.statusListeners.clear();
    this.docChangedListeners.clear();
    this.payloadReplacedListeners.clear();
    this.outlineListeners.clear();
    this.view = null;
  }

  private attachCompositionListener(view: EditorView): void {
    const onCompositionEnd = (): void => {
      this.flushTypography();
      this.flushPlaceholder();
      this.flushUiCopy();
      if (this.pendingModeSync) {
        this.flushModeSync();
      }
      this.flushPendingInput();
    };
    view.contentDOM.addEventListener("compositionend", onCompositionEnd);
    this.compositionCleanup = () => {
      view.contentDOM.removeEventListener("compositionend", onCompositionEnd);
      this.compositionCleanup = null;
    };
  }

  private flushTypography(): void {
    if (this.disposed || this.pendingTypography === null) {
      return;
    }
    if (this.view?.composing) {
      return;
    }
    const typography = this.pendingTypography;
    this.pendingTypography = null;
    const effect = setTypographyEffect(typography);
    if (this.view) {
      this.view.dispatch({ effects: effect });
    } else {
      this.state = this.state.update({ effects: effect }).state;
    }
  }

  private flushPlaceholder(): void {
    if (this.disposed || !this.untitled || this.pendingPlaceholder === null) {
      return;
    }
    if (this.view?.composing) {
      return;
    }
    const text = this.pendingPlaceholder;
    this.pendingPlaceholder = null;
    const effect = setPlaceholderEffect(text);
    if (this.view) {
      this.view.dispatch({ effects: effect });
    } else {
      this.state = this.state.update({ effects: effect }).state;
    }
  }

  private flushUiCopy(): void {
    if (this.disposed || this.pendingUiCopy === null) {
      return;
    }
    if (this.view?.composing) {
      return;
    }
    const copy = this.pendingUiCopy;
    this.pendingUiCopy = null;
    const effect = setEditorUiCopyEffect(copy);
    if (this.view) {
      this.view.dispatch({ effects: effect });
    } else {
      this.state = this.state.update({ effects: effect }).state;
    }
  }

  /**
   * Defers the mode compartment reconfiguration out of the update listener.
   * CM6 forbids a synchronous dispatch while an update is being processed;
   * an active IME composition additionally defers until `compositionend`.
   */
  private requestModeSync(): void {
    if (this.disposed) {
      return;
    }
    if (this.view?.composing) {
      this.pendingModeSync = true;
      return;
    }
    if (this.modeSyncScheduled) {
      return;
    }
    this.modeSyncScheduled = true;
    queueMicrotask(() => {
      this.modeSyncScheduled = false;
      this.flushModeSync();
    });
  }

  private flushModeSync(): void {
    if (this.disposed) {
      return;
    }
    if (this.view?.composing) {
      this.pendingModeSync = true;
      return;
    }
    this.pendingModeSync = false;
    const tier = previewTierFor(this.currentState.doc.length);
    const effective = this.previewPreference && tier !== "source";
    if (effective === this.modeAttached) {
      return;
    }
    // Set the flag before dispatch: the update listener runs synchronously
    // and would otherwise schedule the same sync again.
    this.modeAttached = effective;
    const effect = setModeEffect(effective ? livePreview() : []);
    if (this.view) {
      this.view.dispatch({ effects: effect });
    } else {
      this.state = this.state.update({ effects: effect }).state;
    }
  }

  private attachUpdateListener(view: EditorView): void {
    this.view = view;
    this.state = view.state;
    const id = ++this.attachmentId;
    const listener = EditorView.updateListener.of((update) => {
      if (this.disposed || this.attachmentId !== id || this.view !== view) {
        return;
      }
      this.handleUpdate(update);
    });
    view.dispatch({ effects: StateEffect.appendConfig.of(listener) });
    this.state = view.state;
  }

  private get currentState(): EditorState {
    return this.view?.state ?? this.state;
  }

  private handleUpdate(update: ViewUpdate): void {
    if (this.disposed) {
      return;
    }
    if (update.docChanged) {
      // The target offset moved; continuing the old animation would land on a
      // stale line. A new outline click starts a fresh animation.
      this.cancelScrollAnimation();
    }
    const previousOutline = update.startState.field(headingOutline, false);
    this.state = update.state;
    const nextOutline = update.state.field(headingOutline, false);
    if (previousOutline !== nextOutline) {
      this.scheduleOutlineNotify();
    }
    if (!update.docChanged && !update.selectionSet) {
      return;
    }

    let saveState = this.snapshot.saveState;
    let immediateStatus = false;

    if (update.docChanged && !this.snapshot.readOnly && saveState === "clean") {
      saveState = "dirty";
      immediateStatus = true;
    }

    const selection = selectionOf(update.state);
    const cursor = cursorAt(update.state, selection.head);
    const tier = previewTierFor(update.state.doc.length);
    const effective = this.previewPreference && tier !== "source";
    if (effective !== this.modeAttached) {
      this.requestModeSync();
    }
    this.publish(
      {
        saveState,
        selection,
        cursor,
        previewTier: tier,
        livePreviewPreferred: this.previewPreference,
        livePreview: effective,
      },
      immediateStatus,
    );

    // Notify after the dirty snapshot is visible, so SaveCoordinator can move
    // the same store from dirty to scheduled without being overwritten by the
    // editor's own state transition.
    if (update.docChanged) {
      for (const listener of [...this.docChangedListeners]) {
        listener();
      }
    }
  }

  private publish(
    patch: Partial<
      Pick<
        EditorSessionSnapshot,
        | "saveState"
        | "selection"
        | "cursor"
        | "previewTier"
        | "livePreviewPreferred"
        | "livePreview"
        | "fileName"
      >
    >,
    immediateStatus = false,
  ): void {
    const saveState = patch.saveState ?? this.snapshot.saveState;
    const selection = patch.selection ?? this.snapshot.selection;
    const cursor = patch.cursor ?? this.snapshot.cursor;
    const previewTier = patch.previewTier ?? this.snapshot.previewTier;
    const livePreviewPreferred = patch.livePreviewPreferred ?? this.snapshot.livePreviewPreferred;
    const livePreview = patch.livePreview ?? this.snapshot.livePreview;
    const fileName = patch.fileName ?? this.snapshot.fileName;

    if (
      saveState === this.snapshot.saveState &&
      sameSelection(selection, this.snapshot.selection) &&
      sameCursor(cursor, this.snapshot.cursor) &&
      previewTier === this.snapshot.previewTier &&
      livePreviewPreferred === this.snapshot.livePreviewPreferred &&
      livePreview === this.snapshot.livePreview &&
      fileName === this.snapshot.fileName
    ) {
      return;
    }

    const next: EditorSessionSnapshot = Object.freeze({
      ...this.snapshot,
      saveState,
      dirty: saveState !== "clean" && saveState !== "readonly",
      previewTier,
      livePreviewPreferred,
      livePreview,
      fileName,
      selection,
      cursor,
      version: this.snapshot.version + 1,
    });
    this.snapshot = next;

    for (const listener of [...this.listeners]) {
      listener();
    }

    if (immediateStatus) {
      this.flushStatus();
    } else {
      this.scheduleStatus();
    }
  }

  private scheduleStatus(): void {
    if (this.statusTimer !== null) {
      return;
    }
    this.statusTimer = setTimeout(() => {
      this.statusTimer = null;
      this.flushStatus();
    }, this.statusThrottleMs);
  }

  private scheduleOutlineNotify(): void {
    if (this.disposed || this.outlineTimer !== null || this.outlineListeners.size === 0) {
      return;
    }
    this.outlineTimer = setTimeout(() => {
      this.outlineTimer = null;
      this.flushOutlineNotify();
    }, this.statusThrottleMs);
  }
}
