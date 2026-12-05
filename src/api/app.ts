import express from "express";
import { rateLimit } from "express-rate-limit";
import { errorHandler } from "../shared/http/error-handler.js";

export const app = express();

app.disable("x-powered-by");
// Apply the request budget before parsing bodies so rejected traffic does not
// consume JSON parsing work first. Keep the parser's explicit size ceiling.
app.use(rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 100,
  standardHeaders: true,
  legacyHeaders: false
}));
app.use(express.json({ limit: "100kb" }));

app.get("/", (_req, res) => {
  res.sendFile("public/index.html", { root: process.cwd() });
});

app.get("/health", (_req, res) => {
  res.status(200).json({ status: "ok" });
});

app.use((_req, res) => {
  res.status(404).json({ error: "Not found" });
});

app.use(errorHandler);
