export const OPEN_API_PATH = "/api/open/v1";
export const DEVELOPER_CONSOLE_PATH = "/api/v1/developers";
export const DEVELOPER_LIMITS = { minute: 30, day: 1000, keys: 5 } as const;
export const OPEN_API_SAMPLE_QUESTIONS_ROUTE = "/papers/:paperId/sample-questions";
export const OPEN_API_ENDPOINTS = {
  chapters: "/chapters",
  articles: "/articles",
  papers: "/papers",
  sampleQuestions: OPEN_API_SAMPLE_QUESTIONS_ROUTE.replace(":paperId", "{paperId}"),
} as const;
export const OPEN_API_ARTICLES = {
  series: ["study", "notes"], defaultSeries: "study", chapterPattern: /^\d{1,3}$/,
  defaultPage: 1, maxPage: 10000, defaultLimit: 20, maxLimit: 50,
} as const;
export const OPEN_API_PAPER_ID = /^[a-z0-9-]{1,100}$/;
export const DEVELOPER_OPENAPI_DOCUMENT = "/developers/openapi.json";
export const DEVELOPER_AGENT_DOCUMENT = "/developers/agent.txt";

export interface DeveloperKey {
  id: string;
  name: string;
  prefix: string;
  createdAt: string;
}

export interface DeveloperConsoleState {
  registeredAt: string | null;
  dayCount: number;
  keys: DeveloperKey[];
}
