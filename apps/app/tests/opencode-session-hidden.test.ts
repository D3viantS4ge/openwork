import { describe, expect, test } from "bun:test";

import { createClient } from "../src/app/lib/opencode";
import { forkSession, setSessionHidden } from "../src/app/lib/opencode-session";

const baseUrl = "https://engine.example/opencode";

function session(id: string, metadata?: Record<string, unknown>) {
  return {
    id,
    slug: id,
    projectID: "project-hidden",
    directory: "/workspace/hidden",
    title: id,
    version: "1",
    time: { created: 1, updated: 2 },
    ...(metadata === undefined ? {} : { metadata }),
  };
}

function metadataFromBody(body: unknown): Record<string, unknown> | undefined {
  if (typeof body !== "object" || body === null || !("metadata" in body)) return undefined;
  const metadata = body.metadata;
  if (typeof metadata !== "object" || metadata === null || Array.isArray(metadata)) return undefined;
  return Object.fromEntries(Object.entries(metadata));
}

async function withFetch(
  respond: (request: Request, body: unknown) => Response,
  run: (requests: Request[]) => Promise<void>,
) {
  const originalFetch = globalThis.fetch;
  const requests: Request[] = [];
  Object.defineProperty(globalThis, "fetch", {
    configurable: true,
    value: async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      requests.push(request);
      const body = request.method === "GET" || request.method === "HEAD"
        ? undefined
        : await request.clone().json().catch(() => undefined);
      return respond(request, body);
    },
  });
  try {
    await run(requests);
  } finally {
    globalThis.fetch = originalFetch;
  }
}

describe("hidden session metadata", () => {
  test("setSessionHidden merges hidden=true without dropping other metadata", async () => {
    const client = createClient(baseUrl);
    await withFetch((request, body) => {
      if (request.method === "GET" && new URL(request.url).pathname === "/opencode/session/ses_1") {
        return Response.json(session("ses_1", { foo: "bar" }));
      }
      if (request.method === "PATCH" && new URL(request.url).pathname === "/opencode/session/ses_1") {
        return Response.json(session("ses_1", metadataFromBody(body)));
      }
      return new Response(null, { status: 404 });
    }, async (requests) => {
      const updated = await setSessionHidden(client, "ses_1", true);
      expect(updated.metadata).toEqual({ foo: "bar", hidden: true });
      const patch = requests.find((request) => request.method === "PATCH");
      expect(patch).toBeDefined();
      expect(await patch?.json()).toEqual({ metadata: { foo: "bar", hidden: true } });
    });
  });

  test("forkSession removes hidden from the copied metadata and keeps the rest", async () => {
    const client = createClient(baseUrl);
    await withFetch((request, body) => {
      const path = new URL(request.url).pathname;
      if (request.method === "POST" && path === "/opencode/session/ses_hidden/fork") {
        return Response.json(session("ses_fork", { hidden: true, foo: "bar" }));
      }
      if (request.method === "GET" && path === "/opencode/session/ses_fork") {
        return Response.json(session("ses_fork", { hidden: true, foo: "bar" }));
      }
      if (request.method === "PATCH" && path === "/opencode/session/ses_fork") {
        return Response.json(session("ses_fork", metadataFromBody(body)));
      }
      return new Response(null, { status: 404 });
    }, async (requests) => {
      const forked = await forkSession(client, "ses_hidden", "msg_1");
      expect(forked.id).toBe("ses_fork");
      expect(forked.metadata).toEqual({ foo: "bar" });
      const patch = requests.find((request) => request.method === "PATCH");
      expect(patch).toBeDefined();
      expect(await patch?.json()).toEqual({ metadata: { foo: "bar" } });
    });
  });

  test("forkSession leaves visible forks untouched", async () => {
    const client = createClient(baseUrl);
    await withFetch((request) => {
      const path = new URL(request.url).pathname;
      if (request.method === "POST" && path === "/opencode/session/ses_visible/fork") {
        return Response.json(session("ses_visible_fork", { foo: "bar" }));
      }
      return new Response(null, { status: 404 });
    }, async (requests) => {
      const forked = await forkSession(client, "ses_visible");
      expect(forked.metadata).toEqual({ foo: "bar" });
      expect(requests).toHaveLength(1);
      expect(requests[0]?.method).toBe("POST");
    });
  });
});
