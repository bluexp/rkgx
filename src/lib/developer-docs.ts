import {
  DEVELOPER_LIMITS, DEVELOPER_OPENAPI_DOCUMENT, OPEN_API_ARTICLES, OPEN_API_ENDPOINTS, OPEN_API_PAPER_ID, OPEN_API_PATH,
} from "@/lib/developer-api";
import { FREE_QUESTION_LIMIT } from "@/lib/security";

const string = { type: "string" };
const integer = { type: "integer" };
const boolean = { type: "boolean" };
const object = (properties: Record<string, object>) => ({ type: "object", required: Object.keys(properties), properties });
const array = (items: object) => ({ type: "array", items });
const { defaultSeries, series, chapterPattern, defaultPage, maxPage, defaultLimit, maxLimit } = OPEN_API_ARTICLES;
const seriesSchema = { ...string, enum: series };

interface DeveloperEndpoint {
  id: string;
  title: string;
  path: string;
  description: string;
  example: string;
  parameters?: { name: string; in: "query" | "path"; description: string; schema: object; required?: true }[];
  fields: Record<string, object>;
  envelope?: Record<string, object>;
  error?: 400 | 404;
}

export const developerEndpoints: DeveloperEndpoint[] = [
  {
    id: "listChapters", title: "教材章节", path: OPEN_API_ENDPOINTS.chapters,
    description: "返回《信息系统项目管理师教程（第4版）》的章节目录，按章节顺序排列。查询文章时使用这里返回的章节 code。",
    example: OPEN_API_ENDPOINTS.chapters,
    fields: { code: string, ordinal: integer, title: string, printStart: { ...integer, nullable: true }, summary: string },
  },
  {
    id: "listArticles", title: "文章目录", path: OPEN_API_ENDPOINTS.articles,
    description: "分页返回学习笔记或教材改写版的标题、摘要和阅读路径。hasMore 为 true 时可查询下一页，publishedDate 可能为空字符串。",
    example: `${OPEN_API_ENDPOINTS.articles}?series=notes&chapter=9&page=1&limit=10`,
    parameters: [
      { name: "series", in: "query", schema: { ...seriesSchema, default: defaultSeries }, description: "study 为学习笔记（默认），notes 为教材改写版。" },
      { name: "chapter", in: "query", schema: { ...string, pattern: chapterPattern.source }, description: "可选。传教材章节接口返回的 code，例如 9。" },
      { name: "page", in: "query", schema: { ...integer, minimum: 1, maximum: maxPage, default: defaultPage }, description: `页码，默认 ${defaultPage}，范围 1–${maxPage}。` },
      { name: "limit", in: "query", schema: { ...integer, minimum: 1, maximum: maxLimit, default: defaultLimit }, description: `每页条数，默认 ${defaultLimit}，范围 1–${maxLimit}。` },
    ],
    envelope: { series: seriesSchema, page: integer, limit: integer, hasMore: boolean },
    fields: { id: string, number: { ...integer, nullable: true }, title: string, summary: string, chapterCode: { ...string, nullable: true }, publishedDate: string, url: string },
    error: 400,
  },
  {
    id: "listPapers", title: "历年试卷", path: OPEN_API_ENDPOINTS.papers,
    description: "返回历年综合知识试卷及其收录题量。使用 year、term（上或下）、batch 筛选结果，以 id 查询公开样题。",
    example: OPEN_API_ENDPOINTS.papers,
    fields: { id: string, year: integer, term: string, batch: integer, subject: string, sourceKind: string, questionCount: integer, url: string },
  },
  {
    id: "listPaperSampleQuestions", title: "试卷公开样题", path: OPEN_API_ENDPOINTS.sampleQuestions,
    description: `返回试卷公开试做范围内已发布且可计分的样题。每套最多 ${FREE_QUESTION_LIMIT} 道，items 可能为空。parts 按小题顺序排列，包含可选的 label 和 choices（键为选项字母，值为选项文字）。answer 为参考答案字符串。`,
    example: OPEN_API_ENDPOINTS.sampleQuestions.replace("{paperId}", "2026-1-1-general"),
    parameters: [{ name: "paperId", in: "path", required: true, description: "使用历年试卷接口返回的 id。", schema: { ...string, pattern: OPEN_API_PAPER_ID.source } }],
    envelope: { paperId: string },
    fields: {
      id: string, number: { ...integer, nullable: true }, label: string, type: string, stem: string,
      parts: array({ type: "object", required: ["choices"], properties: { label: string, choices: { type: "object", additionalProperties: string } } }),
      answer: string, url: string,
    },
    error: 404,
  },
];

export const developerErrors = {
  400: "请求参数有误，修正参数后重试。",
  401: "密钥缺失、无效或已撤销，检查运行环境里的密钥配置。",
  403: "密钥所属账号暂时停用，提示用户检查账号状态。",
  404: "资源或接口不存在，确认路径或重新从试卷列表取得 ID。",
  429: "达到调用配额，按 Retry-After 响应头指定的秒数等待。",
  503: "服务暂时不可用，短暂退避后有限重试。",
};

export const developerQuota = `同一开发者的所有密钥共享每分钟 ${DEVELOPER_LIMITS.minute} 次、每天 ${DEVELOPER_LIMITS.day} 次的配额。每日配额按北京时间 00:00 重置，通过鉴权的已开放接口请求计入用量。`;

export function developerResponseFields({ envelope, fields }: DeveloperEndpoint) {
  return [...Object.keys(envelope ?? {}), `items[] { ${Object.keys(fields).join(", ")} }`].join(", ");
}

export function developerCurl(baseUrl: string) {
  return [
    `curl -sS -i '${baseUrl}${OPEN_API_ENDPOINTS.chapters}' \\`,
    '  -H "Authorization: Bearer $RKGX_API_KEY"',
  ].join("\n");
}

export function buildDeveloperAgentPrompt(siteOrigin: string) {
  const baseUrl = new URL(OPEN_API_PATH, siteOrigin).href;
  const endpoints = developerEndpoints.map((endpoint) => [
    `### ${endpoint.title} · GET ${endpoint.path}`,
    endpoint.description,
    ...(endpoint.parameters ?? []).map(({ name, in: location, description }) => `- ${location === "path" ? "路径参数" : "查询参数"} \`${name}\`：${description}`),
    `- 返回字段：\`${developerResponseFields(endpoint)}\`。`,
    `- 示例：\`GET ${baseUrl}${endpoint.example}\``,
  ].join("\n"));

  return [
    "# 软考高项 API 接入提示词",
    "请协助用户把信息系统项目管理师学习平台接入自己的应用或工作流。若任务是开发，沿用用户项目的技术栈，提供可运行的服务端调用代码、环境变量配置和验证步骤。若任务是查询，可通过 HTTP 工具调用接口并引用返回的数据。当前环境无法发起请求时，请标明验证尚未运行，并提供可执行的测试命令。",
    "## 鉴权与连通检查",
    [
      `- API 基础地址：${baseUrl}`,
      `- OpenAPI 规范：${new URL(DEVELOPER_OPENAPI_DOCUMENT, siteOrigin).href}`,
      "- 将开发者中心的真实密钥保存在智能体平台的密钥配置或服务端环境变量 `RKGX_API_KEY`。所有开放 API 请求使用 `Authorization: Bearer <密钥>`，只向上述基础地址发送此请求头。避免在对话、客户端代码、URL 或日志中写入密钥。",
      "- 如需测试连接，在配置密钥后执行下方命令。已有 HTTP 工具时，可以直接发送同样的 GET 请求。",
      "```bash", developerCurl(baseUrl), "```",
    ].join("\n"),
    "## 开发者 Key 开放接口",
    ...endpoints,
    "## 响应与重试",
    [
      `- 读取 HTTP 状态码，再检查 JSON 的 \`ok\`。成功时为 \`true\`；失败响应提供 \`error\` 和 \`message\`。返回的 \`url\` 是站内相对路径，请用 ${new URL(siteOrigin).origin} 解析。`,
      `- ${developerQuota} 只分页读取任务所需结果，按章节或试卷 ID 复用已取得的数据。`,
      ...Object.entries(developerErrors).map(([status, description]) => `- ${status}：${description}`),
      "- 文章接口提供目录和摘要，试卷接口提供公开样题。要阅读正文或练习整套试卷，请提供接口返回的网页链接。部分样题结果为空时直接说明。",
    ].join("\n"),
    "## 论文资料 MCP",
    [
      `- 支持 MCP 的智能体可另外连接 ${new URL("/api/essay-mcp", siteOrigin).href}。它通过 HTTP POST 接收 JSON-RPC 2.0，使用 \`Content-Type: application/json\`，无需开发者 Key。用 \`initialize\` 协商版本，再用 \`tools/list\` 获取工具定义。`,
      '- `search_essay_materials` 支持可选的 `query`（2–100 字符）、`year`（2000–2100）、`term`（上或下）和 `batch`（0–9）。例如 `tools/call` 的 `params` 可传 `{"name":"search_essay_materials","arguments":{"query":"风险管理"}}`。返回 `structuredContent.papers`，包含题目 ID、标题、考期和链接，最多 8 条。',
      "- `read_essay_material` 接收上一工具返回的 `id`，返回 `structuredContent.paper`，包含题面、分项要求、写作解析、关键词、教材定位及链接。找不到时为 `null`。将题名或知识点用作查询词。",
    ].join("\n"),
  ].join("\n\n") + "\n";
}

export function buildDeveloperOpenApi(siteOrigin: string) {
  const json = (schema: object) => ({ "application/json": { schema } });
  const errorSchema = object({ ok: { ...boolean, enum: [false] }, error: string, message: string });
  const errorResponse = (code: keyof typeof developerErrors) => ({
    description: developerErrors[code],
    content: json(errorSchema),
    ...(code === 429 && { headers: { "Retry-After": { description: "建议等待的秒数", schema: integer } } }),
  });
  const paths = Object.fromEntries(developerEndpoints.map((endpoint) => [endpoint.path, {
    get: {
      operationId: endpoint.id,
      summary: endpoint.title,
      description: endpoint.description,
      ...(endpoint.parameters && { parameters: endpoint.parameters }),
      responses: {
        "200": {
          description: "成功",
          content: json(object({ ok: { ...boolean, enum: [true] }, ...endpoint.envelope, items: array(object(endpoint.fields)) })),
        },
        ...(endpoint.error && { [endpoint.error]: errorResponse(endpoint.error) }),
        "401": errorResponse(401), "403": errorResponse(403), "429": errorResponse(429), "503": errorResponse(503),
      },
    },
  }]));

  return {
    openapi: "3.0.3",
    info: { title: "软考高项开放 API", version: "1.0.0", description: developerQuota },
    servers: [{ url: new URL(OPEN_API_PATH, siteOrigin).href }],
    security: [{ developerKey: [] }],
    components: { securitySchemes: { developerKey: { type: "http", scheme: "bearer" } } },
    paths,
  };
}
