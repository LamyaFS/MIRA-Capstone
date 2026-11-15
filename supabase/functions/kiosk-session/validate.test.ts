// Unit tests for kiosk-session request validation.
// Run: node --test supabase/functions/kiosk-session/validate.test.ts
// (Not deployed: deploy bundles only what index.ts imports.)

import assert from "node:assert/strict";
import { test } from "node:test";

import { validateKioskRequest } from "./validate.ts";

const SESSION = "11111111-2222-4333-8444-555555555555";

const code = (body: Record<string, unknown>) => {
  const result = validateKioskRequest(body);
  return result.ok ? "ok" : result.code;
};

test("valid requests for every action", () => {
  assert.equal(code({ action: "start_exercise", session_id: SESSION, sequence_number: 1 }), "ok");
  assert.equal(code({ action: "skip_exercise", session_id: SESSION, sequence_number: 2 }), "ok");
  assert.equal(
    code({ action: "complete_exercise", session_id: SESSION, sequence_number: 1, sets_completed: 2, repetitions_completed: 10 }),
    "ok",
  );
  assert.equal(code({ action: "complete_session", session_id: SESSION }), "ok");
  assert.equal(code({ action: "end_session", session_id: SESSION }), "ok");
});

test("complete_exercise requires at least one completed set", () => {
  assert.equal(
    code({ action: "complete_exercise", session_id: SESSION, sequence_number: 1, sets_completed: 0, repetitions_completed: 0 }),
    "invalid_progress",
  );
  assert.equal(
    code({ action: "complete_exercise", session_id: SESSION, sequence_number: 1, sets_completed: 0, repetitions_completed: 5 }),
    "invalid_progress",
  );
});

test("complete_exercise requires both progress values", () => {
  assert.equal(code({ action: "complete_exercise", session_id: SESSION, sequence_number: 1 }), "invalid_progress");
  assert.equal(
    code({ action: "complete_exercise", session_id: SESSION, sequence_number: 1, sets_completed: 1 }),
    "invalid_progress",
  );
});

test("progress values are rejected on other actions", () => {
  assert.equal(code({ action: "start_exercise", session_id: SESSION, sequence_number: 1, sets_completed: 1 }), "invalid_request");
  assert.equal(code({ action: "complete_session", session_id: SESSION, repetitions_completed: 3 }), "invalid_request");
});

test("malformed input is rejected", () => {
  assert.equal(code({ action: "drop_table", session_id: SESSION }), "invalid_request");
  assert.equal(code({ action: "start_exercise", session_id: "not-a-uuid", sequence_number: 1 }), "invalid_request");
  assert.equal(code({ action: "start_exercise", session_id: SESSION }), "invalid_request");
  assert.equal(code({ action: "start_exercise", session_id: SESSION, sequence_number: 0 }), "invalid_request");
  assert.equal(code({ action: "start_exercise", session_id: SESSION, sequence_number: 1.5 }), "invalid_request");
  assert.equal(
    code({ action: "complete_exercise", session_id: SESSION, sequence_number: 1, sets_completed: -1, repetitions_completed: 0 }),
    "invalid_request",
  );
  assert.equal(
    code({ action: "complete_exercise", session_id: SESSION, sequence_number: 1, sets_completed: "2", repetitions_completed: 10 }),
    "invalid_request",
  );
});

test("validated request carries only typed values", () => {
  const result = validateKioskRequest({
    action: "complete_exercise",
    session_id: SESSION,
    sequence_number: 3,
    sets_completed: 2,
    repetitions_completed: 10,
  });
  assert.deepEqual(result, {
    ok: true,
    request: { action: "complete_exercise", sessionId: SESSION, sequenceNumber: 3, setsCompleted: 2, repetitionsCompleted: 10 },
  });
});

test("start_linked_session takes no other fields (the robot is the caller)", () => {
  assert.deepEqual(validateKioskRequest({ action: "start_linked_session" }),
    { ok: true, request: { action: "start_linked_session" } });
  assert.equal(code({ action: "start_linked_session", session_id: SESSION }), "invalid_request");
  assert.equal(code({ action: "start_linked_session", sequence_number: 1 }), "invalid_request");
});
