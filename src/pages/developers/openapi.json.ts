import type { APIRoute } from "astro";
import { buildDeveloperOpenApi } from "@/lib/developer-docs";

export const GET: APIRoute = ({ locals, url }) => Response.json(
  buildDeveloperOpenApi(locals.runtime.env.SITE_ORIGIN || url.origin),
);
