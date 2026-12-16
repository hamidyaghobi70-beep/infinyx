import type { EventBusPort, EventEnvelope, EventHandler } from "./contracts.js";

interface EventSubscription {
  readonly handler: EventHandler<unknown>;
}

export class InMemoryEventBus implements EventBusPort {
  private readonly handlers = new Map<string, Set<EventSubscription>>();

  subscribe<TPayload>(type: string, handler: EventHandler<TPayload>): () => void {
    if (!type.trim()) {
      throw new TypeError("Event type must be a non-empty string.");
    }
    if (typeof handler !== "function") {
      throw new TypeError("Event handler must be a function.");
    }

    const bucket = this.handlers.get(type) ?? new Set<EventSubscription>();
    const subscription: EventSubscription = { handler: handler as EventHandler<unknown> };
    bucket.add(subscription);
    this.handlers.set(type, bucket);

    let active = true;
    return () => {
      if (!active) return;
      active = false;
      bucket.delete(subscription);
      if (bucket.size === 0 && this.handlers.get(type) === bucket) {
        this.handlers.delete(type);
      }
    };
  }

  hasSubscribers(type: string): boolean {
    return (this.handlers.get(type)?.size ?? 0) > 0;
  }

  async publish<TPayload>(type: string, payload: TPayload): Promise<void> {
    await this.dispatch(type, payload, false);
  }

  async publishIfSubscribed<TPayload>(type: string, payload: TPayload): Promise<boolean> {
    return this.dispatch(type, payload, true);
  }

  /**
   * The handler snapshot is taken synchronously before the first await. This makes
   * the subscriber check and dispatch selection one atomic event-loop operation.
   */
  private async dispatch<TPayload>(
    type: string,
    payload: TPayload,
    requireSubscriber: boolean
  ): Promise<boolean> {
    if (!type.trim()) {
      throw new TypeError("Event type must be a non-empty string.");
    }

    const handlers = [...(this.handlers.get(type) ?? [])].map(subscription => subscription.handler);
    if (requireSubscriber && handlers.length === 0) return false;

    const envelope: EventEnvelope<TPayload> = Object.freeze({
      type,
      payload,
      occurredAt: new Date()
    });
    const results = await Promise.allSettled(
      handlers.map((handler) =>
        Promise.resolve().then(() => handler(envelope as EventEnvelope<unknown>))
      )
    );
    const failures = results
      .filter((result): result is PromiseRejectedResult => result.status === "rejected")
      .map((result) => result.reason);

    if (failures.length > 0) {
      throw new AggregateError(failures, "One or more event handlers failed.");
    }
    return handlers.length > 0;
  }
}
