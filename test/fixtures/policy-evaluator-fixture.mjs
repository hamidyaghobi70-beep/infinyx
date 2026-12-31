export default {
  async evaluate(request, options) {
    if (request.action === "hang") {
      return new Promise(() => undefined);
    }

    if (request.action === "disconnect-hang") {
      // Keep the evaluator alive after IPC disconnect so the parent must
      // enforce its deadline and terminate the child process.
      setInterval(() => {}, 1_000);
      process.disconnect();
      return new Promise(() => undefined);
    }

    if (request.action === "ignore-sigterm") {
      process.on("SIGTERM", () => {});
      return new Promise(() => undefined);
    }

    if (request.action === "error-secret") {
      throw new Error("fixture-secret-error-text");
    }

    if (request.action === "stderr-secret") {
      process.stderr.write("fixture-secret-stderr-text");
      process.exit(19);
    }

    if (request.action === "cooperative") {
      return new Promise((resolve) => {
        if (options.signal.aborted) {
          resolve({ effect: "deny", reason: "Stopped cooperatively." });
          return;
        }
        options.signal.addEventListener("abort", () => {
          resolve({ effect: "deny", reason: "Stopped cooperatively." });
        }, { once: true });
      });
    }

    if (request.action === "malformed-ipc") {
      process.send({ type: "unexpected", decision: { effect: "allow" } });
      return { effect: "allow", reason: "Valid evaluator result after malformed progress." };
    }
    if (request.action === "duplicate-result") {
      process.send({
        type: "result",
        decision: { effect: "deny", reason: "First terminal candidate." }
      });
      return { effect: "allow", reason: "Later evaluator return must not replace the first candidate." };
    }

    if (request.action === "crash") process.exit(23);
    if (request.action === "invalid") return { effect: "allow" };
    if (request.action === "deny") {
      return { effect: "deny", reason: "Explicit fixture denial." };
    }
    if (request.action === "heap-limit") {
      const v8 = await import("node:v8");
      return {
        effect: v8.getHeapStatistics().heap_size_limit < 256 * 1024 * 1024 ? "allow" : "deny",
        reason: "V8 heap limit inspected."
      };
    }

    if (request.action === "deadline") {
      return {
        effect: typeof options.deadlineAt === "number" ? "allow" : "deny",
        reason: "Deadline context inspected."
      };
    }
    return { effect: "allow", reason: "Explicit fixture grant." };
  }
};
