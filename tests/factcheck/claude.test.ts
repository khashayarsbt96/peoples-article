import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import Anthropic from "@anthropic-ai/sdk";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { ClaudeModel, ClaudeWebSearch } from "@/lib/factcheck/claude";
import type { ResearchRequest } from "@/lib/factcheck/ai";

/*
 * Checks the Claude wiring against a local stand-in for the Anthropic API that
 * replays streamed responses, so no key or network is needed: the request we
 * send, how a paused search turn is resumed, and how sources and quotes are
 * read back out of the response.
 */

type Block = Record<string, unknown>;
let replies: string[] = [];
const received: { body: Record<string, unknown>; headers: IncomingHttpHeaders }[] = [];
let server: Server;
let client: Anthropic;

function stream(content: Block[], stopReason: string, usage: Record<string, unknown> = {}): string {
  const events: Block[] = [
    {
      type: "message_start",
      message: { id: "msg_test", type: "message", role: "assistant", model: "claude-opus-5-5", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } },
    },
  ];
  content.forEach((block, index) => {
    if (block.type === "text") {
      events.push({ type: "content_block_start", index, content_block: { type: "text", text: "", citations: null } });
      events.push({ type: "content_block_delta", index, delta: { type: "text_delta", text: block.text } });
      for (const citation of (block.citations as Block[] | undefined) ?? []) {
        events.push({ type: "content_block_delta", index, delta: { type: "citations_delta", citation } });
      }
    } else {
      events.push({ type: "content_block_start", index, content_block: block });
    }
    events.push({ type: "content_block_stop", index });
  });
  events.push({ type: "message_delta", delta: { stop_reason: stopReason, stop_sequence: null }, usage: { output_tokens: 5, ...usage } });
  events.push({ type: "message_stop" });
  return events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join("");
}

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      received.push({ body: JSON.parse(body), headers: req.headers });
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.end(replies.shift() ?? "");
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  client = new Anthropic({ apiKey: "test-key", baseURL: `http://127.0.0.1:${port}`, maxRetries: 0 });
});

afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

beforeEach(() => {
  replies = [];
  received.length = 0;
});

describe("ClaudeModel", () => {
  const schema = z.object({ answer: z.string() });

  it("asks for JSON matching the schema, with refusal fallback, and returns it parsed", async () => {
    replies.push(stream([{ type: "text", text: '{"answer":"yes"}' }], "end_turn"));
    const result = await new ClaudeModel(client, "claude-opus-5-5").generate({ schema, system: "sys", prompt: "hi", effort: "high" });

    expect(result).toEqual({ ok: true, value: { answer: "yes" } });
    const { body, headers } = received[0];
    expect(body).toMatchObject({ model: "claude-opus-5-5", stream: true, fallbacks: "default", system: "sys" });
    expect(body.output_config).toMatchObject({ effort: "high", format: { type: "json_schema" } });
    expect(headers["anthropic-beta"]).toContain("server-side-fallback-2026-07-01");
  });

  it("reports a refusal, even with half an answer", async () => {
    replies.push(stream([{ type: "text", text: '{"ans' }], "refusal"));
    const result = await new ClaudeModel(client, "claude-opus-5-5").generate({ schema, system: "", prompt: "", effort: "low" });
    expect(result).toEqual({ ok: false, reason: "refused" });
  });

  it("reads only the answer after a fallback model took over", async () => {
    const handOver = { type: "fallback", from: { model: "claude-opus-5-5" }, to: { model: "claude-opus-4-8" } };
    replies.push(stream([{ type: "text", text: '{"ans' }, handOver, { type: "text", text: '{"answer":"yes"}' }], "end_turn"));
    const result = await new ClaudeModel(client, "claude-opus-5-5").generate({ schema, system: "", prompt: "", effort: "low" });
    expect(result).toEqual({ ok: true, value: { answer: "yes" } });
  });

  it("reports an answer that does not match the schema as an error", async () => {
    replies.push(stream([{ type: "text", text: '{"other":1}' }], "end_turn"));
    const result = await new ClaudeModel(client, "claude-opus-5-5").generate({ schema, system: "", prompt: "", effort: "low" });
    expect(result).toEqual({ ok: false, reason: "error" });
  });
});

describe("ClaudeWebSearch", () => {
  const request: ResearchRequest = {
    claims: [{ id: "C1", text: "Ships were hit by drones.", quote: "", role: "core", basis: "reported", attributedTo: "AFP", isStatement: false }],
    eventSummary: "Hormuz ship attacks",
    language: "fa",
    approxPlace: null,
    eventDate: null,
    submittedAt: "2026-12-19",
    citedOutlets: ["AFP"],
    citedUrls: ["https://www.iranintl.com/202612170748"],
    allowedDomains: ["gulfnews.com", "iranintl.com"],
  };

  it("limits search to approved domains, resumes a paused turn, and collects sources and quotes", async () => {
    const searchCall = { type: "server_tool_use", id: "srvtoolu_1", name: "web_search", input: { query: "Hormuz mines AFP" } };
    const searchResult = {
      type: "web_search_tool_result",
      tool_use_id: "srvtoolu_1",
      content: [{ type: "web_search_result", url: "https://gulfnews.com/a", title: "Iran's mine claims lack evidence", encrypted_content: "x", page_age: "December 19, 2026" }],
    };
    replies.push(stream([searchCall, searchResult], "pause_turn", { server_tool_use: { web_search_requests: 1 } }));

    const fetchResult = {
      type: "web_fetch_tool_result",
      tool_use_id: "srvtoolu_2",
      content: { type: "web_fetch_result", url: "https://www.iranintl.com/202612170748", retrieved_at: null, content: { type: "document", title: "Eight tankers hit in 24 hours", citations: null, source: { type: "text", media_type: "text/plain", data: "..." } } },
    };
    const cited = {
      type: "text",
      text: "C1: AFP found ships were hit by drones.",
      citations: [{ type: "web_search_result_location", url: "https://gulfnews.com/a", title: "Iran's mine claims lack evidence", encrypted_index: "y", cited_text: "Ships are hit by drones, AFP found" }],
    };
    replies.push(stream([fetchResult, cited], "end_turn", { server_tool_use: { web_search_requests: 2 } }));

    const result = await new ClaudeWebSearch(client, "claude-opus-5-5").research(request);
    if (!result.ok) throw new Error("research failed");

    // First request: tools restricted to the approved list.
    const tools = received[0].body.tools as Block[];
    expect(tools.map((t) => t.type)).toEqual(["web_search_20260318", "web_fetch_20260318"]);
    expect(tools.every((t) => JSON.stringify(t.allowed_domains) === JSON.stringify(request.allowedDomains))).toBe(true);
    expect(JSON.stringify(received[0].body.messages)).toContain("https://www.iranintl.com/202612170748");

    // Second request: the paused turn sent back unchanged, nothing added.
    const messages = received[1].body.messages as { role: string; content: Block[] }[];
    expect(messages).toHaveLength(2);
    expect(messages[1].role).toBe("assistant");
    expect(messages[1].content.map((b) => b.type)).toEqual(["server_tool_use", "web_search_tool_result"]);

    expect(result.value.searches).toBe(3);
    expect(result.value.notes).toBe("C1: AFP found ships were hit by drones. [https://gulfnews.com/a]");
    expect(result.value.sources).toEqual([
      { url: "https://gulfnews.com/a", title: "Iran's mine claims lack evidence", publishedAt: "December 19, 2026", quotes: [] },
      { url: "https://www.iranintl.com/202612170748", title: "Eight tankers hit in 24 hours", publishedAt: null, quotes: [] },
      { url: "https://gulfnews.com/a", title: "Iran's mine claims lack evidence", publishedAt: null, quotes: ["Ships are hit by drones, AFP found"] },
    ]);
  });

  it("reports failed searches as an error, not as no coverage, so the check is retried", async () => {
    const call = (id: string) => ({ type: "server_tool_use", id, name: "web_search", input: { query: "q" } });
    const outage = (id: string) => ({ type: "web_search_tool_result", tool_use_id: id, content: { type: "web_search_tool_result_error", error_code: "unavailable" } });
    replies.push(stream([call("a"), outage("a"), call("b"), outage("b"), { type: "text", text: "Search was unavailable." }], "end_turn"));
    const result = await new ClaudeWebSearch(client, "claude-opus-5-5").research(request);
    expect(result).toEqual({ ok: false, reason: "error" });
  });

  it("treats reaching the search limit as finished, not failed", async () => {
    const limit = { type: "web_search_tool_result", tool_use_id: "a", content: { type: "web_search_tool_result_error", error_code: "max_uses_exceeded" } };
    const empty = { type: "web_search_tool_result", tool_use_id: "b", content: [] };
    replies.push(stream([empty, limit, { type: "text", text: "C1: nothing found." }], "end_turn"));
    const result = await new ClaudeWebSearch(client, "claude-opus-5-5").research(request);
    expect(result).toMatchObject({ ok: true, value: { sources: [], notes: "C1: nothing found." } });
  });

  it("stops resuming after the continuation limit", async () => {
    for (let i = 0; i < 5; i++) replies.push(stream([{ type: "text", text: "searching " }], "pause_turn"));
    const result = await new ClaudeWebSearch(client, "claude-opus-5-5", { searches: 1, fetches: 1, continuations: 1 }).research(request);
    expect(received).toHaveLength(2);
    expect(result.ok).toBe(true);
  });
});
