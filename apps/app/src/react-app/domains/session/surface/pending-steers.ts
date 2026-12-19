import type { ComposerDraft } from "../../../../app/types";
import type { ComposerSessionState, QueuedComposerItem } from "./composer-state-store";

/**
 * A steer is admitted to the engine as soon as it is sent, but the running
 * loop only promotes it at its next safe boundary (a tool call or the end of
 * the current turn). Keep the submitted draft and message identity here so an
 * empty-composer Ctrl/Cmd+Enter can promote the pending steer through the
 * same revert-and-resend path the message editor already uses.
 */
export type PendingSteer = {
  messageId: string;
  draft: ComposerDraft & { messageId: string };
  composer: ComposerSessionState;
  sentAt: number;
};

export type EmptyComposerSubmitTarget =
  | { kind: "steer"; steer: PendingSteer }
  | { kind: "queue"; item: QueuedComposerItem }
  | null;

/**
 * Pending steers take precedence over local queued follow-ups: a steer was
 * already admitted to the engine, and the empty-composer shortcut continues
 * the Ctrl/Cmd+Enter gesture that created it. Local queue items keep their
 * normal idle drain when no steer is waiting.
 */
export function resolveEmptyComposerSubmit(
  steers: readonly PendingSteer[],
  queued: readonly QueuedComposerItem[],
): EmptyComposerSubmitTarget {
  const steer = steers[steers.length - 1];
  if (steer) return { kind: "steer", steer };
  const item = queued[0];
  return item ? { kind: "queue", item } : null;
}

const pendingSteersBySession = new Map<string, PendingSteer[]>();

export function recordPendingSteer(sessionId: string, steer: PendingSteer): void {
  const current = pendingSteersBySession.get(sessionId) ?? [];
  const existing = current.findIndex((item) => item.messageId === steer.messageId);
  const next = existing >= 0
    ? current.map((item, index) => (index === existing ? steer : item))
    : [...current, steer];
  pendingSteersBySession.set(sessionId, next);
}

export function getPendingSteers(sessionId: string): readonly PendingSteer[] {
  return pendingSteersBySession.get(sessionId) ?? [];
}

export function removePendingSteer(sessionId: string, messageId: string): void {
  const current = pendingSteersBySession.get(sessionId);
  if (!current) return;
  const next = current.filter((item) => item.messageId !== messageId);
  if (next.length === current.length) return;
  if (next.length > 0) pendingSteersBySession.set(sessionId, next);
  else pendingSteersBySession.delete(sessionId);
}

/** Drop the matching steer and every steer admitted before it. */
export function removePendingSteersThrough(sessionId: string, messageId: string): void {
  const current = pendingSteersBySession.get(sessionId);
  if (!current) return;
  const index = current.findIndex((item) => item.messageId === messageId);
  if (index < 0) return;
  const next = current.slice(index + 1);
  if (next.length > 0) pendingSteersBySession.set(sessionId, next);
  else pendingSteersBySession.delete(sessionId);
}

export function clearPendingSteers(sessionId: string): void {
  pendingSteersBySession.delete(sessionId);
}

/** Test-only: forget every session's pending steers. */
export function resetPendingSteersForTests(): void {
  pendingSteersBySession.clear();
}
