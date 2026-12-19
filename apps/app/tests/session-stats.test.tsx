/** @jsxImportSource react */
import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import { SessionStats } from "../src/react-app/domains/session/surface/session-stats";

test("renders merged session and subagent totals", () => {
  const html = renderToStaticMarkup(
    <SessionStats
      session={{
        cost: 0.13,
        tokens: {
          input: 3_100,
          output: 210,
          reasoning: 61,
          cache: { read: 1_110, write: 15 },
        },
      }}
      contextTokens={4_225}
      contextCost={0.01}
      contextLimit={200_000}
    />,
  );

  expect(html).toContain("$0.13");
  expect(html).toContain("4.2K in");
  expect(html).toContain("271 out");
  expect(html).toContain("61 reasoning");
  expect(html).toContain("1.1K cache read");
  expect(html).toContain("15 cache write");
  expect(html).toContain("26.3% cache hit");
});
