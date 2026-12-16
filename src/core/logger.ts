import pino, { type DestinationStream, type Logger } from "pino";

const sensitiveFieldNames = new Set([
  "password",
  "token",
  "accesstoken",
  "refreshtoken",
  "idtoken",
  "sessiontoken",
  "secret",
  "clientsecret",
  "apikey",
  "authorization",
  "cookie",
  "setcookie",
  "xapikey",
  "xauthtoken",
  "privatekey",
  "signingkey",
  "encryptionkey",
  "databaseurl",
  "connectionstring",
  "dsn"
]);

function normalizeFieldName(name: string): string {
  return name.toLowerCase().replace(/[-_.]/gu, "");
}

function isSensitiveField(name: string): boolean {
  const normalized = normalizeFieldName(name);
  if (sensitiveFieldNames.has(normalized)) return true;
  return /password|token|secret|apikey|authorization|cookie|privatekey|signingkey|encryptionkey|databaseurl|connectionstring/u.test(normalized);
}

/**
 * Redact sensitive values at every object depth, including arrays and
 * snake_case/camelCase variants. Repeated references are marked so cyclic
 * input cannot cause unbounded recursion during log serialization.
 */
function redactSensitiveFields(value: unknown, seen = new WeakSet<object>()): unknown {
  if (value === null || typeof value !== "object") return value;
  if (seen.has(value)) return "[Circular]";
  seen.add(value);

  if (Array.isArray(value)) {
    return value.map((item) => redactSensitiveFields(item, seen));
  }

  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return value;

  return Object.fromEntries(
    Object.entries(value).map(([key, child]) => [
      key,
      isSensitiveField(key)
        ? "[REDACTED]"
        : redactSensitiveFields(child, seen)
    ])
  );
}

/**
 * Pino does not pass child bindings through formatters.bindings. Wrap child()
 * so every child binding is sanitized before Pino stores or serializes it.
 */
function withRedactedChildBindings<T>(instance: T): T {
  // Keep the public generic type opaque: Pino's Logger generic parameters are
  // invariant, so Logger<never, boolean> is not assignable to Logger<any, any>.
  const typedInstance = instance as unknown as Logger;
  const originalChild = typedInstance.child.bind(typedInstance);
  const wrappedChild = (
    bindings: Parameters<Logger["child"]>[0],
    options?: Parameters<Logger["child"]>[1]
  ) => {
    const sanitizedBindings = redactSensitiveFields(bindings) as typeof bindings;
    const child =
      options === undefined
        ? originalChild(sanitizedBindings)
        : originalChild(sanitizedBindings, options);
    return withRedactedChildBindings(child);
  };

  // A Proxy preserves Pino's Logger typing and behavior without mutating its
  // overloaded child() method in place.
  return new Proxy(instance as object, {
    get(target, property, receiver) {
      if (property === "child") return wrappedChild;
      return Reflect.get(target, property, receiver);
    }
  }) as T;
}

/** Create the shared structured logger; destination injection keeps redaction testable. */
export function createLogger(destination?: DestinationStream) {
  const options = {
    level: process.env.LOG_LEVEL ?? "info",
    formatters: {
      log(object: Record<string, unknown>) {
        return redactSensitiveFields(object) as Record<string, unknown>;
      },
      bindings(bindings: Record<string, unknown>) {
        return redactSensitiveFields(bindings) as Record<string, unknown>;
      }
    }
  };
  const instance = destination ? pino(options, destination) : pino(options);
  return withRedactedChildBindings(instance);
}

export const logger = createLogger();
