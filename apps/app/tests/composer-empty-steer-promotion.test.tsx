/** @jsxImportSource react */
import { afterAll, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { QueryClientProvider } from "@tanstack/react-query";
import { createRequire } from "node:module";
import { act } from "react";
import { createRoot } from "react-dom/client";

import type { OpenworkSessionSnapshot } from "../src/app/lib/openwork-server";
import type { ComposerDraft } from "../src/app/types";

const registeredDom = typeof globalThis.window === "undefined" || typeof globalThis.document === "undefined";
if (registeredDom) GlobalRegistrator.register({ url: "http://localhost/" });
afterAll(async () => {
  if (registeredDom) await GlobalRegistrator.unregister();
});

const workspaceId = "workspace-empty-steer";
const sessionId = "session-empty-steer";

function createSnapshot(status: OpenworkSessionSnapshot["status"]): OpenworkSessionSnapshot {
  const messageId = `${sessionId}-user-message`;
  return {
    session: {
      id: sessionId,
      slug: sessionId,
      projectID: "project-empty-steer",
      directory: "/tmp/project-empty-steer",
      title: "Empty steer promotion",
      version: "1",
      time: { created: 1, updated: 1 },
    },
    messages: [{
      info: {
        id: messageId,
        sessionID: sessionId,
        role: "user",
        time: { created: 1 },
        agent: "build",
        model: { providerID: "test", modelID: "test-model" },
      },
      parts: [{ id: `${messageId}-part`, sessionID: sessionId, messageID: messageId, type: "text", text: "Running task" }],
    }],
    todos: [],
    status,
  };
}

async function waitFor(predicate: () => boolean, label: string) {
  const deadline = Date.now() + 2_000;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await act(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 10));
    });
  }
  throw new Error(`Timed out waiting for ${label}`);
}

test("empty Ctrl+Enter promotes the last pending steer through revert-and-resend", async () => {
  const require = createRequire(import.meta.url);
  for (const moduleId of [
    "lexical",
    "@lexical/react/LexicalComposer.js",
    "@lexical/react/LexicalPlainTextPlugin.js",
    "@lexical/react/LexicalContentEditable.js",
    "@lexical/react/LexicalErrorBoundary.js",
    "@lexical/react/LexicalOnChangePlugin.js",
    "@lexical/react/LexicalHistoryPlugin.js",
    "@lexical/react/LexicalComposerContext.js",
  ]) {
    const moduleExports = require(moduleId);
    mock.module(moduleId, () => moduleExports);
  }
  const [
    { createOpenworkServerClient },
    { IDLE_CLOUD_MCP_SUBMISSION_GATE_STATE },
    { useComposerStateStore },
    { getReactQueryClient },
    { LocalProvider },
    { ShellConfigProvider },
    { PlatformProvider, createDefaultPlatform },
    { DenAuthProvider },
    { DesktopConfigProvider },
    lexical,
  ] = await Promise.all([
    import("../src/app/lib/openwork-server"),
    import("../src/react-app/domains/connections/cloud-mcp-submit-readiness"),
    import("../src/react-app/domains/session/surface/composer-state-store"),
    import("../src/react-app/infra/query-client"),
    import("../src/react-app/kernel/local-provider"),
    import("../src/react-app/shell/shell-config"),
    import("../src/react-app/kernel/platform"),
    import("../src/react-app/domains/cloud/den-auth-provider"),
    import("../src/react-app/domains/cloud/desktop-config-provider"),
    import("lexical"),
  ]);
  Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", { configurable: true, value: true });
  document.open();
  document.write("<!doctype html><html><body></body></html>");
  document.close();
  Object.defineProperty(document, "compatMode", { configurable: true, value: "CSS1Compat" });
  const fetchStub = async () => new Response("{}", { headers: { "content-type": "application/json" } });
  Object.defineProperty(globalThis, "fetch", { configurable: true, value: fetchStub });
  Object.defineProperty(window, "fetch", { configurable: true, value: fetchStub });
  window.localStorage.setItem("openwork.shell-config", JSON.stringify({ starterCards: false }));
  const snapshot = createSnapshot({ type: "busy" });
  mock.module("@/components/model-select", () => ({ ModelSelect: () => null }));
  mock.module("@/react-app/domains/session/surface/composer/workspace-run-mode-menu", () => ({ WorkspaceRunModeMenu: () => null }));
  mock.module("@/app/lib/opencode-session-native", () => ({
    composeNativeSessionHistory: async () => snapshot,
  }));
  const { SessionSurface } = await import("../src/react-app/domains/session/surface/session-surface");
  const { snapshotKey } = await import("../src/react-app/domains/session/sync/session-sync");
  const { resetPendingSteersForTests, getPendingSteers } = await import("../src/react-app/domains/session/surface/pending-steers");
  resetPendingSteersForTests();
  const queryClient = getReactQueryClient();
  queryClient.clear();
  const key = snapshotKey(workspaceId, sessionId);
  queryClient.setQueryData(key, snapshot);
  const client = createOpenworkServerClient({ baseUrl: "http://127.0.0.1:1", token: "test-token" });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const platform = createDefaultPlatform();
  const sent: ComposerDraft[] = [];

  const surface = (
    <PlatformProvider value={platform}>
      <QueryClientProvider client={queryClient}>
        <DenAuthProvider><DesktopConfigProvider>
          <LocalProvider>
            <ShellConfigProvider>
              <SessionSurface
                client={client}
                workspaceId={workspaceId}
                workspaceRoot="/tmp/project-empty-steer"
                sessionId={sessionId}
                draftScope="local"
                isControlTarget={false}
                opencodeBaseUrl="http://127.0.0.1:1/opencode"
                openworkToken="test-token"
                developerMode
                modelLabel="Test model"
                onModelClick={() => {}}
                modelPickerOpen={false}
                selectedModel={{ providerID: "test", modelID: "test-model" }}
                onModelPickerOpenChange={() => {}}
                onModelChange={() => {}}
                onSendDraft={async (draft) => {
                  sent.push(draft);
                  return { outcome: "accepted" };
                }}
                cloudMcpSubmissionState={IDLE_CLOUD_MCP_SUBMISSION_GATE_STATE}
                onOpenConnect={() => {}}
                onDraftChange={() => {}}
                attachmentsEnabled={false}
                attachmentsDisabledReason="Not needed in this test"
                modelVariantLabel="Default"
                modelVariant={null}
                onModelVariantChange={() => {}}
                agentLabel="OpenWork"
                selectedAgent={null}
                listAgents={async () => []}
                onSelectAgent={() => {}}
                listCommands={async () => []}
                recentFiles={[]}
                searchFiles={async () => []}
                isRemoteWorkspace
                isSandboxWorkspace={false}
                providerConnectedCount={1}
              />
            </ShellConfigProvider>
          </LocalProvider>
        </DesktopConfigProvider></DenAuthProvider>
      </QueryClientProvider>
    </PlatformProvider>
  );

  try {
    await act(async () => root.render(surface));
    await waitFor(
      () => container.querySelector('[contenteditable="true"][data-lexical-editor="true"]') !== null,
      "the composer editor",
    );
    const editor = container.querySelector<HTMLElement>('[contenteditable="true"][data-lexical-editor="true"]');
    if (!editor) throw new Error("Composer editor did not mount");
    const lexicalEditor = lexical.getNearestEditorFromDOMNode(editor);
    if (!lexicalEditor) throw new Error("Composer Lexical editor is unavailable");
    const selectEditor = async () => {
      await act(async () => {
        lexicalEditor.update(() => {
          lexical.$getRoot().selectEnd();
        }, { discrete: true });
      });
    };

    await act(async () => useComposerStateStore.getState().setDraft(sessionId, "First steer"));
    await waitFor(() => container.querySelector('[data-lexical-editor="true"]')?.textContent === "First steer", "the first steer draft");
    await selectEditor();
    await act(async () => {
      editor.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true, cancelable: true }));
    });
    await waitFor(() => sent.length === 1, "the first steer submission");
    const firstSteerId = sent[0]?.messageId;
    if (!firstSteerId) throw new Error("Expected the first steer message identity");

    await waitFor(() => container.querySelector('[data-lexical-editor="true"]')?.textContent === "", "the cleared first composer");
    await act(async () => useComposerStateStore.getState().setDraft(sessionId, "Second steer"));
    await waitFor(() => container.querySelector('[data-lexical-editor="true"]')?.textContent === "Second steer", "the second steer draft");
    await selectEditor();
    await act(async () => {
      editor.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true, cancelable: true }));
    });
    await waitFor(() => sent.length === 2, "the second steer submission");
    const secondSteerId = sent[1]?.messageId;
    if (!secondSteerId) throw new Error("Expected the second steer message identity");
    expect(getPendingSteers(sessionId).map((item) => item.messageId)).toEqual([firstSteerId, secondSteerId]);

    await waitFor(() => container.querySelector('[data-lexical-editor="true"]')?.textContent === "", "the cleared second composer");
    await selectEditor();
    await act(async () => {
      editor.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true, cancelable: true }));
    });
    await waitFor(() => sent.length === 3, "the promoted steer");

    expect(sent[2]?.text).toBe("Second steer");
    expect(sent[2]?.revertMessageId).toBe(secondSteerId);
    expect(getPendingSteers(sessionId)).toEqual([]);
  } finally {
    await act(async () => root.unmount());
    resetPendingSteersForTests();
    useComposerStateStore.setState({ sessions: {}, queuedDrafts: {}, pendingMessages: {}, failedDrafts: {} });
    queryClient.clear();
    container.remove();
    mock.restore();
  }
});
