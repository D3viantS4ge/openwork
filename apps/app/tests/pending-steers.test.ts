import { afterEach, expect, test } from "bun:test";

import type { ComposerDraft } from "../src/app/types";
import {
  clearPendingSteers,
  getPendingSteers,
  recordPendingSteer,
  removePendingSteer,
  removePendingSteersThrough,
  resetPendingSteersForTests,
  resolveEmptyComposerSubmit,
} from "../src/react-app/domains/session/surface/pending-steers";
import type { ComposerSessionState, QueuedComposerItem } from "../src/react-app/domains/session/surface/composer-state-store";

const sessionId = "ses_pending_steers";

function steer(messageId: string, text: string) {
  const draft: ComposerDraft & { messageId: string } = {
    messageId,
    mode: "prompt",
    parts: [{ type: "text", text }],
    attachments: [],
    text,
  };
  const composer: ComposerSessionState = {
    draft: text,
    mode: "prompt",
    attachments: [],
    mentions: {},
    pasteParts: [],
    revertMessageId: null,
  };
  return { messageId, draft, composer, sentAt: 1 };
}

afterEach(() => resetPendingSteersForTests());

test("keeps pending steers in admission order and removes through a promoted steer", () => {
  recordPendingSteer(sessionId, steer("msg_first", "First"));
  recordPendingSteer(sessionId, steer("msg_second", "Second"));
  recordPendingSteer(sessionId, steer("msg_third", "Third"));

  expect(getPendingSteers(sessionId).map((item) => item.messageId)).toEqual([
    "msg_first",
    "msg_second",
    "msg_third",
  ]);

  removePendingSteersThrough(sessionId, "msg_second");
  expect(getPendingSteers(sessionId).map((item) => item.messageId)).toEqual(["msg_third"]);

  removePendingSteer(sessionId, "msg_third");
  expect(getPendingSteers(sessionId)).toEqual([]);
});

test("a promoted steer clears earlier steers but keeps later ones", () => {
  recordPendingSteer(sessionId, steer("msg_first", "First"));
  recordPendingSteer(sessionId, steer("msg_second", "Second"));

  removePendingSteersThrough(sessionId, "msg_first");
  expect(getPendingSteers(sessionId).map((item) => item.messageId)).toEqual(["msg_second"]);

  clearPendingSteers(sessionId);
  expect(getPendingSteers(sessionId)).toEqual([]);
});

test("records a retried steer once", () => {
  recordPendingSteer(sessionId, steer("msg_same", "Before"));
  recordPendingSteer(sessionId, steer("msg_same", "After"));

  expect(getPendingSteers(sessionId)).toHaveLength(1);
  expect(getPendingSteers(sessionId)[0]?.draft.text).toBe("After");
});

test("pending steers take precedence over the local queue", () => {
  const queued: QueuedComposerItem = {
    id: "queued-first",
    draft: { mode: "prompt", parts: [{ type: "text", text: "Queued" }], attachments: [], text: "Queued" },
  };

  expect(resolveEmptyComposerSubmit([], [])).toBeNull();
  expect(resolveEmptyComposerSubmit([], [queued])).toEqual({ kind: "queue", item: queued });

  recordPendingSteer(sessionId, steer("msg_first", "First"));
  recordPendingSteer(sessionId, steer("msg_second", "Second"));
  expect(resolveEmptyComposerSubmit(getPendingSteers(sessionId), [queued])).toMatchObject({
    kind: "steer",
    steer: { messageId: "msg_second" },
  });
});
