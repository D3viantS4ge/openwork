import { create } from "zustand";

import { createPromptMessageID } from "../../../../app/lib/opencode";
import type { ComposerAttachment, ComposerDraft, PromptMode } from "../../../../app/types";
import type { ComposerMentionKind } from "./composer/mention-encoding";

export type QueuedComposerItem = {
  id: string;
  draft: ComposerDraft;
};

export type ComposerPastePart = {
  id: string;
  label: string;
  text: string;
  lines: number;
};

export type ComposerSessionState = {
  draft: string;
  /** Shell mode is entered by typing `!` as the first character; commands run without the LLM. */
  mode: PromptMode;
  attachments: ComposerAttachment[];
  mentions: Record<string, ComposerMentionKind>;
  pasteParts: ComposerPastePart[];
  revertMessageId: string | null;
};

export function snapshotComposerSessionState(state: ComposerSessionState): ComposerSessionState {
  return {
    draft: state.draft,
    mode: state.mode,
    attachments: state.attachments.map((attachment) => ({ ...attachment })),
    mentions: { ...state.mentions },
    pasteParts: state.pasteParts.map((part) => ({ ...part })),
    revertMessageId: state.revertMessageId,
  };
}

export type ComposerStateStore = {
  failedDrafts: Record<string, ComposerSessionState[]>;
  pendingMessages: Record<string, {
    draft: ComposerDraft & { messageId: string };
    /** The composer as submitted, so a send whose hold is released later can still be saved as unsent. */
    composer: ComposerSessionState;
    previousMessageIds: string[];
    submissionMessageIds: readonly string[];
    serverMessageId?: string;
    preparedText?: string;
    settled: boolean;
  }[]>;
  pendingFocusSessionId: string | null;
  sessions: Record<string, ComposerSessionState>;
  queuedDrafts: Record<string, QueuedComposerItem[]>;
  setDraft: (sessionId: string, draft: string) => void;
  setMode: (sessionId: string, mode: PromptMode) => void;
  replaceDraft: (sessionId: string, draft: string, revertMessageId?: string | null) => void;
  replacePrompt: (
    sessionId: string,
    draft: string,
    attachments: ComposerAttachment[],
    revertMessageId?: string | null,
  ) => void;
  hydrateDraft: (sessionId: string, draft: string, preserveState?: boolean, mode?: PromptMode) => void;
  clearRevertTarget: (sessionId: string) => void;
  setAttachments: (sessionId: string, attachments: ComposerAttachment[]) => void;
  setMentions: (sessionId: string, mentions: Record<string, ComposerMentionKind>) => void;
  setPasteParts: (sessionId: string, pasteParts: ComposerPastePart[]) => void;
  appendQueuedDraft: (sessionId: string, draft: ComposerDraft) => void;
  removeQueuedDraft: (sessionId: string, id: string) => void;
  updateQueuedDraft: (sessionId: string, id: string, draft: ComposerDraft) => void;
  reorderQueuedDrafts: (sessionId: string, ids: string[]) => void;
  clearQueuedDrafts: (sessionId: string) => void;
  prependQueuedDrafts: (sessionId: string, items: QueuedComposerItem[]) => void;
  clearSession: (sessionId: string) => void;
};

const EMPTY_ATTACHMENTS: ComposerAttachment[] = [];
const EMPTY_MENTIONS: Record<string, ComposerMentionKind> = {};
const EMPTY_PASTE_PARTS: ComposerPastePart[] = [];
const EMPTY_QUEUED_DRAFTS: QueuedComposerItem[] = [];
const composerSessionDraftScopes = new Map<string, string>();

export function claimComposerSessionDraftScope(sessionId: string, scopeKey: string) {
  const session = sessionId.trim();
  if (!session) return;
  composerSessionDraftScopes.set(session, scopeKey);
}

export function getComposerSessionDraftScope(sessionId: string) {
  return composerSessionDraftScopes.get(sessionId.trim()) ?? null;
}

export function persistableComposerDraftText(text: string) {
  return text.replace(/\[attachment [^\]]+\]/g, "");
}

export function composerDraftNeedsHydration(input: {
  claimedScopeKey: string | null;
  nextScopeKey: string;
  currentText: string;
  storedText: string;
}) {
  return input.claimedScopeKey !== input.nextScopeKey
    || persistableComposerDraftText(input.currentText) !== input.storedText;
}

function createEmptyComposerSession(): ComposerSessionState {
  return {
    draft: "",
    mode: "prompt",
    attachments: [],
    mentions: {},
    pasteParts: [],
    revertMessageId: null,
  };
}

function getWritableSession(state: ComposerStateStore, sessionId: string): ComposerSessionState {
  return state.sessions[sessionId] ?? createEmptyComposerSession();
}

// crypto.randomUUID is secure-context-only; getRandomValues still works on
// plain-HTTP LAN origins.
function queuedItemId(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return Array.from(
    crypto.getRandomValues(new Uint8Array(16)),
    (byte) => byte.toString(16).padStart(2, "0"),
  ).join("");
}

function createQueuedItem(draft: ComposerDraft, id?: string): QueuedComposerItem {
  return { id: id ?? queuedItemId(), draft: { ...draft, messageId: draft.messageId ?? createPromptMessageID() } };
}

export const useComposerStateStore = create<ComposerStateStore>((set) => ({
  failedDrafts: {},
  pendingMessages: {},
  pendingFocusSessionId: null,
  sessions: {},
  queuedDrafts: {},
  setDraft: (sessionId, draft) => set((state) => {
    const current = getWritableSession(state, sessionId);
    if (current.draft === draft) return state;
    return { sessions: { ...state.sessions, [sessionId]: { ...current, draft } } };
  }),
  setMode: (sessionId, mode) => set((state) => {
    const current = getWritableSession(state, sessionId);
    if (current.mode === mode) return state;
    return { sessions: { ...state.sessions, [sessionId]: { ...current, mode } } };
  }),
  replaceDraft: (sessionId, draft, revertMessageId = null) => set((state) => {
    const current = getWritableSession(state, sessionId);
    const target = revertMessageId?.trim() || null;
    if (current.draft === draft && current.revertMessageId === target) return state;
    return { sessions: { ...state.sessions, [sessionId]: { ...current, draft, revertMessageId: target } } };
  }),
  replacePrompt: (sessionId, draft, attachments, revertMessageId = null) => set((state) => {
    const current = getWritableSession(state, sessionId);
    const target = revertMessageId?.trim() || null;
    if (
      current.draft === draft
      && current.attachments === attachments
      && current.revertMessageId === target
      && current.mode === "prompt"
      && Object.keys(current.mentions).length === 0
      && current.pasteParts.length === 0
    ) return state;
    return {
      sessions: {
        ...state.sessions,
        [sessionId]: {
          ...current,
          draft,
          attachments,
          mode: "prompt",
          mentions: {},
          pasteParts: [],
          revertMessageId: target,
        },
      },
    };
  }),
  hydrateDraft: (sessionId, draft, preserveState = false, mode: PromptMode = "prompt") => set((state) => {
    const current = state.sessions[sessionId];
    if (!draft) {
      if (!current) return state;
      // Erasing the text is not a request to cancel an edit. A same-scope
      // re-sync of an empty persisted draft keeps the edited-message target
      // (and clears the other live composer state); only an explicit clear,
      // a replacement, or a scope change cancels editing.
      if (preserveState && current.revertMessageId) {
        if (!current.draft
          && current.mode === mode
          && current.attachments.length === 0
          && Object.keys(current.mentions).length === 0
          && current.pasteParts.length === 0) return state;
        return {
          sessions: {
            ...state.sessions,
            [sessionId]: {
              ...createEmptyComposerSession(),
              mode,
              revertMessageId: current.revertMessageId,
            },
          },
        };
      }
      const sessions = { ...state.sessions };
      delete sessions[sessionId];
      return { sessions };
    }
    if (current && preserveState) {
      // Same-scope re-sync of the persisted draft: keep the live in-session
      // state (revertMessageId for the edit highlight, attachments, mentions,
      // pasteParts) instead of rebuilding from scratch. Rebuilding would drop
      // the edit target before the browser paints, hiding the edited-message
      // highlight. Sending still clears via clearSession; erasing the draft
      // keeps the edit target until an explicit clear.
      if (current.draft === draft && current.mode === mode) return state;
      return { sessions: { ...state.sessions, [sessionId]: { ...current, draft, mode } } };
    }
    if (
      current?.draft === draft
      && current.mode === mode
      && current.attachments.length === 0
      && Object.keys(current.mentions).length === 0
      && current.pasteParts.length === 0
      && current.revertMessageId === null
    ) return state;
    return {
      sessions: {
        ...state.sessions,
        [sessionId]: { ...createEmptyComposerSession(), draft, mode },
      },
    };
  }),
  clearRevertTarget: (sessionId) => set((state) => {
    const current = state.sessions[sessionId];
    if (!current?.revertMessageId) return state;
    return {
      sessions: {
        ...state.sessions,
        [sessionId]: { ...current, revertMessageId: null },
      },
    };
  }),
  setAttachments: (sessionId, attachments) => set((state) => {
    const current = getWritableSession(state, sessionId);
    if (current.attachments === attachments) return state;
    return { sessions: { ...state.sessions, [sessionId]: { ...current, attachments } } };
  }),
  setMentions: (sessionId, mentions) => set((state) => {
    const current = getWritableSession(state, sessionId);
    if (current.mentions === mentions) return state;
    return { sessions: { ...state.sessions, [sessionId]: { ...current, mentions } } };
  }),
  setPasteParts: (sessionId, pasteParts) => set((state) => {
    const current = getWritableSession(state, sessionId);
    if (current.pasteParts === pasteParts) return state;
    return { sessions: { ...state.sessions, [sessionId]: { ...current, pasteParts } } };
  }),
  appendQueuedDraft: (sessionId, draft) => set((state) => {
    const current = state.queuedDrafts[sessionId] ?? EMPTY_QUEUED_DRAFTS;
    return { queuedDrafts: { ...state.queuedDrafts, [sessionId]: [...current, createQueuedItem(draft)] } };
  }),
  removeQueuedDraft: (sessionId, id) => set((state) => {
    const current = state.queuedDrafts[sessionId];
    if (!current) return state;
    const next = current.filter((item) => item.id !== id);
    if (next.length === current.length) return state;
    if (next.length > 0) return { queuedDrafts: { ...state.queuedDrafts, [sessionId]: next } };
    const queuedDrafts = { ...state.queuedDrafts };
    delete queuedDrafts[sessionId];
    return { queuedDrafts };
  }),
  updateQueuedDraft: (sessionId, id, draft) => set((state) => {
    const current = state.queuedDrafts[sessionId];
    if (!current) return state;
    let changed = false;
    const next = current.map((item) => {
      if (item.id !== id) return item;
      changed = true;
      return { ...item, draft: { ...draft, messageId: item.draft.messageId } };
    });
    if (!changed) return state;
    return { queuedDrafts: { ...state.queuedDrafts, [sessionId]: next } };
  }),
  reorderQueuedDrafts: (sessionId, ids) => set((state) => {
    const current = state.queuedDrafts[sessionId];
    if (!current || current.length === 0) return state;
    if (ids.length !== current.length) return state;
    const byId = new Map(current.map((item) => [item.id, item]));
    const next: QueuedComposerItem[] = [];
    for (const id of ids) {
      const item = byId.get(id);
      if (!item) return state;
      next.push(item);
    }
    return { queuedDrafts: { ...state.queuedDrafts, [sessionId]: next } };
  }),
  clearQueuedDrafts: (sessionId) => set((state) => {
    if (!state.queuedDrafts[sessionId]) return state;
    const queuedDrafts = { ...state.queuedDrafts };
    delete queuedDrafts[sessionId];
    return { queuedDrafts };
  }),
  prependQueuedDrafts: (sessionId, items) => set((state) => {
    if (items.length === 0) return state;
    const current = state.queuedDrafts[sessionId] ?? EMPTY_QUEUED_DRAFTS;
    return { queuedDrafts: { ...state.queuedDrafts, [sessionId]: [...items.map((item) => createQueuedItem(item.draft, item.id)), ...current] } };
  }),
  clearSession: (sessionId) => set((state) => {
    if (!state.sessions[sessionId]) return state;
    const sessions = { ...state.sessions };
    delete sessions[sessionId];
    return { sessions };
  }),
}));

export function getComposerDraft(state: ComposerStateStore, sessionId: string): string {
  return state.sessions[sessionId]?.draft ?? "";
}

export function getComposerMode(state: ComposerStateStore, sessionId: string): PromptMode {
  return state.sessions[sessionId]?.mode ?? "prompt";
}

export function getComposerAttachments(state: ComposerStateStore, sessionId: string): ComposerAttachment[] {
  return state.sessions[sessionId]?.attachments ?? EMPTY_ATTACHMENTS;
}

export function getComposerMentions(state: ComposerStateStore, sessionId: string): Record<string, ComposerMentionKind> {
  return state.sessions[sessionId]?.mentions ?? EMPTY_MENTIONS;
}

export function getComposerPasteParts(state: ComposerStateStore, sessionId: string): ComposerPastePart[] {
  return state.sessions[sessionId]?.pasteParts ?? EMPTY_PASTE_PARTS;
}

export function getComposerQueuedDrafts(state: ComposerStateStore, sessionId: string): QueuedComposerItem[] {
  return state.queuedDrafts[sessionId] ?? EMPTY_QUEUED_DRAFTS;
}

export function getComposerRevertMessageId(state: ComposerStateStore, sessionId: string): string | null {
  return state.sessions[sessionId]?.revertMessageId ?? null;
}
