import type { Request, Response, NextFunction } from "express";

/**
 * Adds the same-origin buyer conversation client to published storefront HTML
 * only when the founder explicitly enables the V1 feature flag.
 */
export function rinovyxBuyerConversationWidgetMiddleware(
  _request: Request,
  response: Response,
  next: NextFunction
): void {
  if (process.env.RINOVYX_BUYER_CONVERSATION_ENABLED !== "true") {
    next();
    return;
  }
  const originalSend = response.send.bind(response);
  response.send = ((body?: unknown) => {
    const contentType = String(response.getHeader("Content-Type") ?? "").toLowerCase();
    if (typeof body === "string" && contentType.includes("text/html") &&
        body.includes("</body>") && !body.includes("/rinovyx-buyer-conversation.js")) {
      body = body.replace(
        "</body>",
        '<script defer src="/rinovyx-buyer-conversation.js"></script></body>'
      );
    }
    return originalSend(body as never);
  }) as Response["send"];
  next();
}
