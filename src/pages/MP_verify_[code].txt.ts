import type { APIRoute } from "astro";

/**
 * Serves WeChat Official Account domain verification file dynamically at
 * https://rkgx.cc/MP_verify_<WECHAT_MP_VERIFY_CODE>.txt
 * without needing to commit verification files into git.
 */
export const GET: APIRoute = async ({ params, locals }) => {
  const env = locals.runtime?.env;
  const expectedCode = env?.WECHAT_MP_VERIFY_CODE?.trim();
  const content = env?.WECHAT_MP_VERIFY_CONTENT?.trim() || expectedCode;

  if (!expectedCode || params.code !== expectedCode) {
    return new Response("Not Found", { status: 404 });
  }

  return new Response(content, {
    status: 200,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, max-age=300",
    },
  });
};
