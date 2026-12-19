/** @jsxImportSource react */
import { afterAll, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { QueryClientProvider } from "@tanstack/react-query";
import { createRequire } from "node:module";
import { act } from "react";
import { createRoot } from "react-dom/client";

import type { OpenworkSessionSnapshot } from "../src/app/lib/openwork-server";

const registeredDom = typeof globalThis.window === "undefined" || typeof globalThis.document === "undefined";
if (registeredDom) GlobalRegistrator.register({ url: "http://localhost/" });
afterAll(async () => {
  if (registeredDom) await GlobalRegistrator.unregister();
});

const workspaceId = "workspace-stats-subagent";
const sessionId = "session-stats-subagent";

function createSnapshot(): OpenworkSessionSnapshot {
  return {
    session: {
      id: sessionId,
      slug: sessionId,
      projectID: "project-stats-subagent",
      directory: "/tmp/project-stats-subagent",
      title: "Subagent stats",
      version: "1",
      time: { created: 1, updated: 1 },
      cost: 0.02,
      tokens: { input: 2_000, output: 100, reasoning: 50, cache: { read: 1_000, write: 10 } },
    },
    messages: [],
    todos: [],
    status: { type: "idle" },
    subagentUsage: {
      cost: 0.11,
      tokens: { input: 1_100, output: 110, reasoning: 11, cache: { read: 110, write: 5 } },
    },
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

test("session stats include descendant subagent usage", async () => {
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
    { getReactQueryClient },
    { LocalProvider },
    { ShellConfigProvider },
    { PlatformProvider, createDefaultPlatform },
    { DenAuthProvider },
    { DesktopConfigProvider },
  ] = await Promise.all([
    import("../src/app/lib/openwork-server"),
    import("../src/react-app/domains/connections/cloud-mcp-submit-readiness"),
    import("../src/react-app/infra/query-client"),
    import("../src/react-app/kernel/local-provider"),
    import("../src/react-app/shell/shell-config"),
    import("../src/react-app/kernel/platform"),
    import("../src/react-app/domains/cloud/den-auth-provider"),
    import("../src/react-app/domains/cloud/desktop-config-provider"),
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
  const snapshot = createSnapshot();
  mock.module("@/components/model-select", () => ({ ModelSelect: () => null }));
  mock.module("@/react-app/domains/session/surface/composer/workspace-run-mode-menu", () => ({ WorkspaceRunModeMenu: () => null }));
  mock.module("@/app/lib/opencode-session-native", () => ({
    composeNativeSessionHistory: async () => snapshot,
  }));
  const { SessionSurface } = await import("../src/react-app/domains/session/surface/session-surface");
  const { snapshotKey } = await import("../src/react-app/domains/session/sync/session-sync");
  const queryClient = getReactQueryClient();
  queryClient.clear();
  queryClient.setQueryData(snapshotKey(workspaceId, sessionId), snapshot);
  const client = createOpenworkServerClient({ baseUrl: "http://127.0.0.1:1", token: "test-token" });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const platform = createDefaultPlatform();

  try {
    await act(async () => root.render(
      <PlatformProvider value={platform}>
        <QueryClientProvider client={queryClient}>
          <DenAuthProvider><DesktopConfigProvider>
            <LocalProvider>
              <ShellConfigProvider>
                <SessionSurface
                  client={client}
                  workspaceId={workspaceId}
                  workspaceRoot="/tmp/project-stats-subagent"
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
                  onSendDraft={async () => ({ outcome: "accepted" })}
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
      </PlatformProvider>,
    ));

    await waitFor(() => container.querySelector("[data-testid='session-stats']") !== null, "session stats");
    const stats = container.querySelector("[data-testid='session-stats']")?.textContent ?? "";
    expect(stats).toContain("$0.13");
    expect(stats).toContain("4.2K in");
    expect(stats).toContain("271 out");
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});
