import { randomUUID } from "node:crypto";
import type { ErrorRequestHandler } from "express";
import { logger } from "../../core/logger.js";
import { HttpError } from "../errors/http-error.js";

export const errorHandler: ErrorRequestHandler = (error: unknown, _req, res, _next) => {
  if (error instanceof HttpError) {
    res.status(error.statusCode).json({ error: error.message });
    return;
  }

  if (error && typeof error === "object" && "type" in error) {
    const type = (error as { type?: unknown }).type;
    const known = type === "entity.too.large"
      ? { status: 413, code: "payload_too_large", message: "Request body exceeds the allowed size." }
      : type === "entity.parse.failed"
        ? { status: 400, code: "invalid_json", message: "Request body must contain valid JSON." }
        : type === "encoding.unsupported" || type === "charset.unsupported"
          ? { status: 415, code: "unsupported_media_encoding", message: "Request body encoding is not supported." }
          : null;
    if (known) {
      res.status(known.status).json({
        error: {
          code: known.code,
          message: known.message,
          request_id: randomUUID(),
          retryable: false,
          details: []
        }
      });
      return;
    }
  }

  logger.error({ err: error }, "Unhandled HTTP request error");
  res.status(500).json({ error: "Internal server error" });
};
