import type { APIRoute } from "astro";
import { z } from "zod";
import { essayPath, readEssayMaterial, searchEssayMaterials } from "@/lib/essay-materials";

const protocolVersions = ["2025-11-25", "2025-06-18", "2025-03-26"];
const allowedOrigins = new Set(["https://rkgx.cc", "https://workbuddy.cn", "https://www.workbuddy.cn", "https://open.workbuddy.cn"]);
const idPattern = /^20\d{2}-[12]-\d+-essay$/;
const searchArgs = z.object({
  query: z.string().trim().min(2).max(100).optional(),
  year: z.number().int().min(2000).max(2100).optional(),
  term: z.enum(["上", "下"]).optional(),
  batch: z.number().int().min(0).max(9).optional(),
}).strict();
const readArgs = z.object({ id: z.string().regex(idPattern) }).strict();
const message = z.object({
  jsonrpc: z.literal("2.0"),
  id: z.union([z.string(), z.number(), z.null()]).optional(),
  method: z.string().min(1),
  params: z.record(z.unknown()).optional(),
});

const tools = [
  {
    name: "search_essay_materials",
    description: "用论文主题、年份、考期或批次检索公开题库。输入简短的题名或知识点，不传学伴正文或个人资料。",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", minLength: 2, maxLength: 100 },
        year: { type: "integer", minimum: 2000, maximum: 2100 },
        term: { type: "string", enum: ["上", "下"] },
        batch: { type: "integer", minimum: 0, maximum: 9 },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "read_essay_material",
    description: "按检索结果 ID 读取题面、分项要求、本站写作解析和第四版教材要点与页码。",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string", pattern: idPattern.source } },
      required: ["id"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  },
];

const headers = { "Cache-Control": "no-store" };

function rpcError(id: string | number | null, code: number, text: string, status = 200) {
  return Response.json({ jsonrpc: "2.0", id, error: { code, message: text } }, { status, headers });
}

function toolResult(value: object) {
  return { content: [{ type: "text", text: JSON.stringify(value) }], structuredContent: value };
}

export const ALL: APIRoute = async ({ request, locals }) => {
  const siteOrigin = new URL(locals.runtime.env.SITE_ORIGIN || request.url).origin;
  const clientOrigin = request.headers.get("Origin");
  if (clientOrigin && clientOrigin !== siteOrigin && !allowedOrigins.has(clientOrigin)) {
    return rpcError(null, -32000, "Origin not allowed", 403);
  }
  if (request.method !== "POST") {
    return new Response(null, { status: 405, headers: { ...headers, Allow: "POST" } });
  }
  if (!request.headers.get("Content-Type")?.toLowerCase().startsWith("application/json")) {
    return rpcError(null, -32600, "Expected application/json", 415);
  }
  const version = request.headers.get("MCP-Protocol-Version");
  if (version && !protocolVersions.includes(version)) return rpcError(null, -32600, "Unsupported protocol version", 400);
  if (Number(request.headers.get("Content-Length")) > 4096) return rpcError(null, -32600, "Request too large", 413);

  const body = await request.text();
  if (body.length > 4096) return rpcError(null, -32600, "Request too large", 413);
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return rpcError(null, -32700, "Parse error", 400);
  }
  const envelope = message.safeParse(parsed);
  if (!envelope.success) return rpcError(null, -32600, "Invalid request", 400);
  const { method, params, id } = envelope.data;
  if (id === undefined) return new Response(null, { status: 202, headers });
  const reply = (result: object) => Response.json({ jsonrpc: "2.0", id, result }, { headers });

  if (method === "initialize") {
    const requested = params?.protocolVersion;
    return reply({
      protocolVersion: typeof requested === "string" && protocolVersions.includes(requested) ? requested : protocolVersions[0],
      capabilities: { tools: {} },
      serverInfo: { name: "rkgx-essay-library", version: "1.0.0" },
    });
  }
  if (method === "ping") return reply({});
  if (method === "tools/list") return reply({ tools });
  if (method !== "tools/call") return rpcError(id, -32601, "Method not found");

  const db = locals.runtime.env.DB_CONTENT;
  const args = params?.arguments ?? {};
  if (params?.name === "search_essay_materials") {
    const filter = searchArgs.safeParse(args);
    if (!filter.success) return rpcError(id, -32602, "Invalid search arguments");
    const papers = await searchEssayMaterials(db, filter.data);
    return reply(toolResult({ papers: papers.map(paper => ({ ...paper, url: siteOrigin + essayPath(paper.id) })) }));
  }
  if (params?.name === "read_essay_material") {
    const input = readArgs.safeParse(args);
    if (!input.success) return rpcError(id, -32602, "Invalid material ID");
    const paper = await readEssayMaterial(db, input.data.id);
    return reply(toolResult({
      paper: paper ? { ...paper, textbook: "信息系统项目管理师教程（第4版）", url: siteOrigin + essayPath(paper.id) } : null,
    }));
  }
  return rpcError(id, -32602, "Unknown tool");
};
