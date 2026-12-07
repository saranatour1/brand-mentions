import { getServiceToken, getServiceUrl } from "convex/server";

/**
 * POST to the Convex AI Gateway from any action. Convex handles the
 * credentials, so there's no API key to set. Needs a paid Convex plan; for a
 * local deployment, run `npx convex login` first.
 *
 *   const res = await aiGateway("/v1/chat/completions", { model, messages });
 *
 * Endpoints: https://docs.convex.dev/ai-gateway/api
 */
export async function aiGateway<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch((await getServiceUrl("ai-gateway")) + path, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${await getServiceToken("ai-gateway")}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) {
    throw new AiGatewayError(json?.error?.message ?? res.statusText, res.status);
  }
  return json as T;
}

export class AiGatewayError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(`AI Gateway ${status}: ${message}`);
  }
}
