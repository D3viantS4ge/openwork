/** @jsxImportSource react */
import { afterAll, beforeAll, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { createRequire } from "node:module";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

const registeredDom = typeof globalThis.window === "undefined" || typeof globalThis.document === "undefined";
if (registeredDom) GlobalRegistrator.register({ url: "http://localhost/" });

type EditorModule = typeof import("../src/react-app/domains/session/surface/composer/editor");
type LexicalModule = typeof import("lexical");

let LexicalPromptEditor: EditorModule["LexicalPromptEditor"];
let lexical: LexicalModule;
let previousActEnvironment: unknown;

beforeAll(async () => {
  const require = createRequire(import.meta.url);
  // Bun's isolated test loader cycles Lexical's ESM entries; use their real
  // CJS entries before the app imports the editor (same as the composer tests).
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
  previousActEnvironment = Reflect.get(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  ({ LexicalPromptEditor } = await import("../src/react-app/domains/session/surface/composer/editor"));
  lexical = await import("lexical");
});

afterAll(async () => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", previousActEnvironment);
  if (registeredDom) await GlobalRegistrator.unregister();
});

type MountedEditor = {
  host: HTMLDivElement;
  root: Root;
  editor: HTMLElement;
  lexicalEditor: import("lexical").LexicalEditor;
};

async function mountEditor(
  enterInsertsNewLine: boolean,
  onSubmit: (options: { queue: boolean }) => void,
): Promise<MountedEditor> {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(
      <LexicalPromptEditor
        value=""
        mentions={{}}
        submitDisabled={false}
        enterInsertsNewLine={enterInsertsNewLine}
        placeholder="Test prompt"
        onChange={() => {}}
        onSubmit={onSubmit}
      />,
    );
  });
  const editor = host.querySelector<HTMLElement>('[data-lexical-editor="true"]');
  if (!editor) throw new Error("Expected the Lexical editor");
  const lexicalEditor = lexical.getNearestEditorFromDOMNode(editor);
  if (!lexicalEditor) throw new Error("Expected the Lexical editor instance");
  await act(async () => {
    lexicalEditor.update(() => {
      lexical.$getRoot().selectEnd();
    }, { discrete: true });
  });
  return { host, root, editor, lexicalEditor };
}

async function unmountEditor(mounted: MountedEditor) {
  await act(async () => mounted.root.unmount());
  mounted.host.remove();
}

async function pressEnter(editor: HTMLElement, init: KeyboardEventInit = {}) {
  await act(async () => {
    editor.dispatchEvent(new KeyboardEvent("keydown", {
      key: "Enter",
      bubbles: true,
      cancelable: true,
      ...init,
    }));
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  });
}

function editorText(lexicalEditor: import("lexical").LexicalEditor) {
  return lexicalEditor.getEditorState().read(() => lexical.$getRoot().getTextContent());
}

test("mobile Enter inserts a newline instead of submitting", async () => {
  const onSubmit = mock(() => {});
  const mounted = await mountEditor(true, onSubmit);
  try {
    expect(mounted.editor.getAttribute("enterkeyhint")).toBe("enter");
    await pressEnter(mounted.editor);
    expect(onSubmit).not.toHaveBeenCalled();
    expect(editorText(mounted.lexicalEditor)).toContain("\n");

    // Shift+Enter is still a newline, never a submit.
    await pressEnter(mounted.editor, { shiftKey: true });
    expect(onSubmit).not.toHaveBeenCalled();
  } finally {
    await unmountEditor(mounted);
  }
});

test("mobile Cmd/Ctrl+Enter still submits for hardware keyboards", async () => {
  const onSubmit = mock(() => {});
  const mounted = await mountEditor(true, onSubmit);
  try {
    await pressEnter(mounted.editor, { ctrlKey: true });
    expect(onSubmit).toHaveBeenCalledWith({ queue: true });
  } finally {
    await unmountEditor(mounted);
  }
});

test("desktop Enter still submits and has no mobile newline hint", async () => {
  const onSubmit = mock(() => {});
  const mounted = await mountEditor(false, onSubmit);
  try {
    expect(mounted.editor.hasAttribute("enterkeyhint")).toBe(false);
    await pressEnter(mounted.editor);
    expect(onSubmit).toHaveBeenCalledWith({ queue: false });
  } finally {
    await unmountEditor(mounted);
  }
});
