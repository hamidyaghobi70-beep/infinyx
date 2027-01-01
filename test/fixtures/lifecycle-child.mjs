import { once } from "node:events";
import express from "express";
import { CoreEngine } from "../../dist/core/core-engine.js";
import { startServerRuntime } from "../../dist/core/server-runtime.js";

const mode = process.argv[2] ?? "ready";
const core = new CoreEngine();

core.register({
  id: "worker",
  version: "1.0.0",
  initialize: async () => {
    if (mode === "startup") {
      process.stdout.write("INITIALIZING\n");
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    if (mode === "startup-hang") {
      process.stdout.write("STARTUP_HANG\n");
      await new Promise(() => undefined);
    }
  },
  start: () => {
    process.stdout.write("STARTED\n");
  },
  stop: async () => {
    if (mode === "double-signal") {
      process.stdout.write("CLEANUP_STARTED\n");
      process.stdin.setEncoding("utf8");
      await new Promise((resolve) => {
        const onData = (chunk) => {
          if (chunk.includes("RELEASE")) {
            process.stdin.off("data", onData);
            resolve();
          }
        };
        process.stdin.on("data", onData);
      });
    }
    process.stdout.write("STOPPED\n");
  }
});

const runtimePromise = startServerRuntime({
  app: express(),
  core,
  process,
  exit: (code) => {
    process.stdout.write(`EXIT:${code}\n`);
    process.exit(code);
  },
  logger: {
    info: (fields) => {
      if (fields && typeof fields === "object" && "reason" in fields) {
        process.stdout.write(`SIGNAL:${fields.reason}\n`);
      }
    },
    error: (...args) => process.stderr.write(`${args.map(String).join(" ")}\n`)
  },
  host: "127.0.0.1",
  port: 0,
  environment: "process-signal-test",
  shutdownBudgetMs: mode === "startup-hang" ? 75 : 1_000
});

let runtime;
if (mode === "startup-hang") {
  // Keep the child alive without top-level-await so the real signal deadline
  // can be observed instead of Node exiting with unsettled-await code 13.
  setInterval(() => undefined, 1_000);
} else {
  runtime = await runtimePromise;
}

if (mode === "ipc") {
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (chunk) => {
    if (chunk.includes("SHUTDOWN")) void runtime.shutdown("IPC");
  });
}

if (mode === "startup-hang") {
  // Deliberately no server handle: initialization has not settled.
} else if (mode === "startup" && !runtime.server.listening) {
  // The real signal interrupted startup; shutdown owns the eventual process exit.
  await new Promise(() => undefined);
} else {
  if (!runtime.server.listening) await once(runtime.server, "listening");
  process.stdout.write("READY\n");
}

if (mode === "uncaught") {
  setImmediate(() => {
    throw new Error("intentional uncaught exception for shutdown integration test");
  });
}

if (mode === "unhandled") {
  setImmediate(() => {
    void Promise.reject(new Error("intentional unhandled rejection for shutdown integration test"));
  });
}
