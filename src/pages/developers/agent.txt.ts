import type { APIRoute } from "astro";
import { buildDeveloperAgentPrompt } from "@/lib/developer-docs";

export const GET: APIRoute = ({ locals, url }) => new Response(
  buildDeveloperAgentPrompt(locals.runtime.env.SITE_ORIGIN || url.origin),
  { headers: { "Content-Type": "text/plain; charset=utf-8" } },
);
