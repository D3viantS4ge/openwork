import { afterEach, beforeEach, describe, expect, test } from "bun:test";

// Minimal localStorage stub so the persisted notification store works under bun.
const storage = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
  value: {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => {
      storage.set(key, value);
    },
    removeItem: (key: string) => {
      storage.delete(key);
    },
    clear: () => storage.clear(),
    key: (index: number) => [...storage.keys()][index] ?? null,
    get length() {
      return storage.size;
    },
  },
  configurable: true,
});

import type { Client } from "../src/app/types";

const {
  __applySessionSyncEventForTest,
  __createWorkspaceSessionSyncForTest,
  __disposeWorkspaceSessionSyncForTest,
  seedSessionState,
  trackWorkspaceSessionSync,
} = await import("../src/react-app/domains/session/sync/session-sync");
const { getReactQueryClient } = await import("../src/react-app/infra/query-client");
const { useNotificationStore } = await import("../src/react-app/kernel/notification-store");
const { createClient } = await import("../src/app/lib/opencode");
const { abortSession } = await import("../src/app/lib/opencode-session");
const { interruptSessionTurn, submitAfterInterruption } = await import("../src/app/lib/opencode-interruption");

const WORKSPACE_ID = "ws-unexpected-abort";
const BASE_URL = "http://127.0.0.1:4321";
const syncInput = { workspaceId: WORKSPACE_ID, baseUrl: BASE_URL, openworkToken: "token" };

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createMockClient(options: { abort?: () => Promise<{ data: boolean }> } = {}) {
  return {
    session: {
      abort: async () => (options.abort ? options.abort() : { data: true }),
      messages: async () => ({ data: [] }),
      get: async ({ sessionID }: { sessionID: string }) => ({ data: { id: sessionID, directory: "/tmp/workspace" } }),
      status: async () => ({ data: {} }),
    },
    question: { list: async () => ({ data: [] }) },
    permission: { list: async () => ({ data: [] }) },
  } as unknown as Client;
}

function abortedAssistantUpdate(sessionID: string, messageID: string, parentID?: string) {
  return {
    type: "message.updated",
    properties: {
      info: {
        id: messageID,
        role: "assistant",
        sessionID,
        ...(parentID === undefined ? {} : { parentID }),
        error: { name: "MessageAbortedError", data: { message: "Aborted" } },
        time: { created: 1, completed: 2 },
      },
    },
  } as never;
}

function userMessageUpdate(sessionID: string, messageID: string) {
  return {
    type: "message.updated",
    properties: { info: { id: messageID, role: "user", sessionID } },
  } as never;
}

function notifications() {
  return useNotificationStore.getState().notifications;
}

async function startTurn(sessionID: string, userMessageID: string) {
  await submitAfterInterruption(BASE_URL, sessionID, async () => "sent", userMessageID);
}

const cleanups: Array<() => void> = [];

function track(sessionID: string) {
  const release = trackWorkspaceSessionSync(syncInput, sessionID);
  cleanups.push(release);
}

beforeEach(() => {
  useNotificationStore.setState({ notifications: [] });
  __createWorkspaceSessionSyncForTest(syncInput);
});

afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
  __disposeWorkspaceSessionSyncForTest(syncInput);
  getReactQueryClient().clear();
  useNotificationStore.setState({ notifications: [] });
});

describe("unexpected task abort notification", () => {
  test("an unexpected abort of the locally submitted turn notifies once", async () => {
    const sessionID = "session-unexpected";
    track(sessionID);
    await startTurn(sessionID, "msg-user-1");

    __applySessionSyncEventForTest(syncInput, abortedAssistantUpdate(sessionID, "msg-a1", "msg-user-1"));
    expect(notifications()).toHaveLength(1);
    expect(notifications()[0]?.title).toBe("Task stopped unexpectedly");
    expect(notifications()[0]?.kind).toBe("system");
    expect(notifications()[0]?.severity).toBe("error");
  });

  test("duplicate unexpected abort events notify once", async () => {
    const sessionID = "session-duplicate-unexpected";
    track(sessionID);
    await startTurn(sessionID, "msg-user-1");

    __applySessionSyncEventForTest(syncInput, abortedAssistantUpdate(sessionID, "msg-a1", "msg-user-1"));
    __applySessionSyncEventForTest(syncInput, abortedAssistantUpdate(sessionID, "msg-a1", "msg-user-1"));
    expect(notifications()).toHaveLength(1);
  });

  test("intentional Stop with the SSE event arriving before the abort response stays quiet", async () => {
    const sessionID = "session-stop-sse-first";
    track(sessionID);
    await startTurn(sessionID, "msg-user-1");
    const gate = deferred<{ data: boolean }>();
    const client = createMockClient({ abort: () => gate.promise });

    const stop = interruptSessionTurn(BASE_URL, client, sessionID);
    // The aborted-message event outruns the abort HTTP acknowledgement.
    __applySessionSyncEventForTest(syncInput, abortedAssistantUpdate(sessionID, "msg-a1", "msg-user-1"));
    expect(notifications()).toHaveLength(0);

    gate.resolve({ data: true });
    await stop;
    expect(notifications()).toHaveLength(0);
  });

  test("intentional Stop with the SSE event arriving after the abort response stays quiet", async () => {
    const sessionID = "session-stop-sse-after";
    track(sessionID);
    await startTurn(sessionID, "msg-user-1");

    await interruptSessionTurn(BASE_URL, createMockClient(), sessionID);
    __applySessionSyncEventForTest(syncInput, abortedAssistantUpdate(sessionID, "msg-a1", "msg-user-1"));
    expect(notifications()).toHaveLength(0);
  });

  test("duplicate intentional abort events stay quiet", async () => {
    const sessionID = "session-stop-duplicate";
    track(sessionID);
    await startTurn(sessionID, "msg-user-1");

    await interruptSessionTurn(BASE_URL, createMockClient(), sessionID);
    __applySessionSyncEventForTest(syncInput, abortedAssistantUpdate(sessionID, "msg-a1", "msg-user-1"));
    __applySessionSyncEventForTest(syncInput, abortedAssistantUpdate(sessionID, "msg-a1", "msg-user-1"));
    expect(notifications()).toHaveLength(0);
  });

  test("a second aborted assistant message in the stopped turn stays quiet", async () => {
    const sessionID = "session-stop-second-message";
    track(sessionID);
    await startTurn(sessionID, "msg-user-1");

    await interruptSessionTurn(BASE_URL, createMockClient(), sessionID);
    __applySessionSyncEventForTest(syncInput, abortedAssistantUpdate(sessionID, "msg-a1", "msg-user-1"));
    __applySessionSyncEventForTest(syncInput, abortedAssistantUpdate(sessionID, "msg-a2", "msg-user-1"));
    expect(notifications()).toHaveLength(0);
  });

  test("a failed Stop suppresses that turn, then the next turn's unexpected abort notifies", async () => {
    const sessionID = "session-failed-stop";
    track(sessionID);
    await startTurn(sessionID, "msg-user-1");
    const failing = createMockClient({
      abort: async () => {
        throw new Error("network down");
      },
    });

    await interruptSessionTurn(BASE_URL, failing, sessionID).catch(() => undefined);
    __applySessionSyncEventForTest(syncInput, abortedAssistantUpdate(sessionID, "msg-a1", "msg-user-1"));
    expect(notifications()).toHaveLength(0);

    // A failed Stop stays fenced until the user retries Stop.
    await interruptSessionTurn(BASE_URL, createMockClient(), sessionID);
    await startTurn(sessionID, "msg-user-2");
    __applySessionSyncEventForTest(syncInput, abortedAssistantUpdate(sessionID, "msg-a2", "msg-user-2"));
    expect(notifications()).toHaveLength(1);
  });

  test("intentional Stop then an unexpected abort on the next turn notifies once", async () => {
    const sessionID = "session-stop-next-turn";
    track(sessionID);
    await startTurn(sessionID, "msg-user-1");

    await interruptSessionTurn(BASE_URL, createMockClient(), sessionID);
    __applySessionSyncEventForTest(syncInput, abortedAssistantUpdate(sessionID, "msg-a1", "msg-user-1"));
    expect(notifications()).toHaveLength(0);

    await startTurn(sessionID, "msg-user-2");
    __applySessionSyncEventForTest(syncInput, abortedAssistantUpdate(sessionID, "msg-a2", "msg-user-2"));
    expect(notifications()).toHaveLength(1);
  });

  test("overlapping Stop attempts: first rejects while second is pending, second succeeds, late event stays quiet", async () => {
    const sessionID = "session-overlap-stop";
    track(sessionID);
    await startTurn(sessionID, "msg-user-1");

    const gateA = deferred<{ data: boolean }>();
    const stopA = interruptSessionTurn(BASE_URL, createMockClient({ abort: () => gateA.promise }), sessionID);

    // The second Stop goes through the other abort entry point with a client
    // created by createClient, so it shares the same [baseUrl, sessionID] key.
    const gateB = deferred<{ data: boolean }>();
    const clientB = createClient(BASE_URL, undefined, { token: "token" });
    clientB.session.abort = (async () => gateB.promise) as unknown as typeof clientB.session.abort;
    const stopB = abortSession(clientB, sessionID);

    // A rejects while B is still pending.
    gateA.reject(new Error("network down"));
    await stopA.catch(() => undefined);
    expect(notifications()).toHaveLength(0);

    // B succeeds; the late aborted event must still stay quiet.
    gateB.resolve({ data: true });
    await expect(stopB).resolves.toBe(true);
    __applySessionSyncEventForTest(syncInput, abortedAssistantUpdate(sessionID, "msg-a1", "msg-user-1"));
    expect(notifications()).toHaveLength(0);
  });

  test("abortSession records Stop intent before dispatch when the event outruns its response", async () => {
    const sessionID = "session-abort-session-intent";
    track(sessionID);
    await startTurn(sessionID, "msg-user-1");

    const gate = deferred<{ data: boolean }>();
    const client = createClient(BASE_URL, undefined, { token: "token" });
    client.session.abort = (async () => gate.promise) as unknown as typeof client.session.abort;
    const abort = abortSession(client, sessionID);

    // The aborted-message event arrives before the abort response resolves.
    __applySessionSyncEventForTest(syncInput, abortedAssistantUpdate(sessionID, "msg-a1", "msg-user-1"));
    expect(notifications()).toHaveLength(0);

    gate.resolve({ data: true });
    await expect(abort).resolves.toBe(true);
    expect(notifications()).toHaveLength(0);
  });

  test("a rejected send's turn id leaves the previous turn's abort ambiguous and quiet", async () => {
    const sessionID = "session-rejected-send";
    track(sessionID);
    await startTurn(sessionID, "msg-user-a");
    await submitAfterInterruption(BASE_URL, sessionID, async () => {
      throw new Error("rejected");
    }, "msg-user-b").catch(() => undefined);

    // The rejected send advanced the recorded turn id, so the earlier turn's
    // abort cannot be attributed and is deliberately not surfaced.
    __applySessionSyncEventForTest(syncInput, abortedAssistantUpdate(sessionID, "msg-a1", "msg-user-a"));
    expect(notifications()).toHaveLength(0);
  });

  test("a delayed user-message update does not move the current turn backward", async () => {
    const sessionID = "session-delayed-user-update";
    track(sessionID);
    await startTurn(sessionID, "msg-user-1");
    await startTurn(sessionID, "msg-user-2");
    // Delayed update for the older user message arrives after the newer send.
    __applySessionSyncEventForTest(syncInput, userMessageUpdate(sessionID, "msg-user-1"));

    await interruptSessionTurn(BASE_URL, createMockClient(), sessionID);
    __applySessionSyncEventForTest(syncInput, abortedAssistantUpdate(sessionID, "msg-a1", "msg-user-2"));
    expect(notifications()).toHaveLength(0);
  });

  test("a Stop attempted before the turn id is known does not leak into the next turn", async () => {
    const sessionID = "session-restored-stop";
    track(sessionID);

    // Restored session: no local submission yet, so the current turn id is unknown.
    await interruptSessionTurn(BASE_URL, createMockClient(), sessionID);
    __applySessionSyncEventForTest(syncInput, abortedAssistantUpdate(sessionID, "msg-a1", "msg-user-1"));
    expect(notifications()).toHaveLength(0);

    await startTurn(sessionID, "msg-user-2");
    __applySessionSyncEventForTest(syncInput, abortedAssistantUpdate(sessionID, "msg-a2", "msg-user-2"));
    expect(notifications()).toHaveLength(1);
  });

  test("a historical aborted transcript seeded from a snapshot does not notify", async () => {
    const sessionID = "session-historical";
    track(sessionID);
    seedSessionState(WORKSPACE_ID, {
      session: {
        id: sessionID,
        slug: sessionID,
        projectID: "project-1",
        directory: "/tmp/workspace",
        title: "Historical",
        version: "1",
        time: { created: 1, updated: 1 },
      },
      messages: [{
        info: {
          id: "msg-a1",
          sessionID,
          role: "assistant",
          parentID: "msg-user-1",
          error: { name: "MessageAbortedError", data: { message: "Aborted" } },
          time: { created: 1, completed: 2 },
        },
        parts: [],
      }],
      todos: [],
      status: { type: "idle" },
    } as never);
    expect(notifications()).toHaveLength(0);
  });

  test("delegated child session aborts never notify, even before an explicit child Stop", async () => {
    const parentID = "session-parent";
    const childID = "session-child";
    track(parentID);
    track(childID);
    __applySessionSyncEventForTest(syncInput, {
      type: "session.created",
      properties: { info: { id: childID, parentID } },
    } as never);

    await startTurn(childID, "msg-user-child");
    __applySessionSyncEventForTest(syncInput, abortedAssistantUpdate(childID, "msg-a-child", "msg-user-child"));
    expect(notifications()).toHaveLength(0);
  });
});
