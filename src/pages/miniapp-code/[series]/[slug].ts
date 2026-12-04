import type { APIRoute } from "astro";
import { articleMiniappCode } from "@/lib/article-miniapp-code";

export const GET: APIRoute = ({ locals, params }) =>
  articleMiniappCode(locals.runtime.env, params.series ?? "", params.slug ?? "");
