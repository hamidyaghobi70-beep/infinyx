import { describe, expect, it } from "vitest";
import { mapRacTaskEventRow, RacTaskEventRepositoryError } from "../../src/rac/postgres-task-event-repository.js";

const event = {
  event_id: "8a54ef90-1a3e-4e8f-a9f1-0f47d59fdb33",
  task_id: "4e81a5c1-c5de-4d92-b45d-13c11e8f76ac",
  task_version: "3",
  event_type: "retry_scheduled" as const,
  actor_type: "worker" as const,
  actor_id: "worker-01",
  error_code: "TEMPORARY_FAILURE",
  occurred_at: new Date("2026-12-14T12:05:00.000Z")
};

describe("RAC task audit event mapping", () => {
  it("maps the append-only event envelope", () => {
    expect(mapRacTaskEventRow(event)).toEqual({
      eventId: event.event_id,
      taskId: event.task_id,
      taskVersion: 3,
      eventType: "retry_scheduled",
      actorType: "worker",
      actorId: "worker-01",
      errorCode: "TEMPORARY_FAILURE",
      occurredAt: "2026-12-14T12:05:00.000Z"
    });
  });


  it("supports the lease-renewed event type", () => {
    const renewed = mapRacTaskEventRow({
      ...event,
      event_type: "lease_renewed",
      error_code: null
    });
    expect(renewed.eventType).toBe("lease_renewed");
    expect(renewed.errorCode).toBeUndefined();
  });

  it("rejects unsafe event versions", () => {
    expect(() => mapRacTaskEventRow({ ...event, task_version: "9007199254740992" }))
      .toThrow(RacTaskEventRepositoryError);
  });

  it("rejects invalid event timestamps", () => {
    expect(() => mapRacTaskEventRow({ ...event, occurred_at: "not-a-date" }))
      .toThrow(RacTaskEventRepositoryError);
  });
});
