// Unit tests for kiosk-session request validation.
// Run: node --test supabase/functions/kiosk-session/validate.test.ts
// (Not deployed: deploy bundles only what index.ts imports.)

import assert from "node:assert/strict";
import { test } from "node:test";

import { RECORD_SET_SCORE, validateKioskRequest, validateSetScoreRequest } from "./validate.ts";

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

test("session actions reject the set-score fields (each action has its own field list)", () => {
  assert.equal(code({ action: "complete_session", session_id: SESSION, po: 10 }), "invalid_request");
  assert.equal(code({ action: "start_exercise", session_id: SESSION, sequence_number: 1, set_number: 1 }), "invalid_request");
});

const SHA = "a".repeat(64);
const scoreCode = (body: Record<string, unknown>) => {
  const result = validateSetScoreRequest({ action: RECORD_SET_SCORE, session_id: SESSION, sequence_number: 1, set_number: 1, ...body });
  return result.ok ? "ok" : result.code;
};

test("record_set_score: a scored set (PO 0-15, CF 0-35, 1-10 chunks, model SHA-256)", () => {
  assert.equal(scoreCode({ scored: true, po: 12.3, cf: 27, chunks: 1, model_sha256: SHA }), "ok");
  assert.equal(scoreCode({ scored: true, po: 0, cf: 35, chunks: 2, long_set: true, model_sha256: SHA }), "ok");
  for (const bad of [{ po: 15.1 }, { po: -1 }, { cf: 35.5 }, { chunks: 0 }, { chunks: 11 }, { chunks: 1.5 },
    { model_sha256: "abc" }, { model_sha256: "A".repeat(64) }, { reason: "too_short" }, { long_set: "yes" }]) {
    assert.equal(scoreCode({ scored: true, po: 10, cf: 20, chunks: 1, model_sha256: SHA, ...bad }), "invalid_score", JSON.stringify(bad));
  }
  const result = validateSetScoreRequest({ action: RECORD_SET_SCORE, session_id: SESSION, sequence_number: 2, set_number: 3,
    scored: true, po: 10, cf: 20, chunks: 2, model_sha256: SHA });
  assert.ok(result.ok);
  assert.deepEqual(result.ok && result.request, { action: RECORD_SET_SCORE, sessionId: SESSION, sequenceNumber: 2, setNumber: 3,
    scored: true, po: 10, cf: 20, chunks: 2, longSet: false, modelSha256: SHA, reason: null });
});

test("record_set_score: not scored needs a known reason and nothing else; TS is never accepted", () => {
  for (const reason of ["too_short", "too_long", "not_visible", "two_people", "different_exercise", "unavailable"]) {
    assert.equal(scoreCode({ scored: false, reason }), "ok", reason);
  }
  assert.equal(scoreCode({ scored: false, reason: "tired" }), "invalid_score");
  assert.equal(scoreCode({ scored: false }), "invalid_score");
  assert.equal(scoreCode({ scored: false, reason: "too_short", po: 3 }), "invalid_score");
  assert.equal(scoreCode({ scored: false, reason: "too_short", long_set: true }), "invalid_score");
  assert.equal(scoreCode({ scored: true, po: 10, cf: 20, ts: 30, chunks: 1, model_sha256: SHA }), "invalid_request");
  assert.equal(scoreCode({ scored: "yes", reason: "too_short" }), "invalid_request");
  assert.equal(scoreCode({ scored: false, reason: "too_short", set_number: 0 }), "invalid_request");
  assert.equal(scoreCode({ scored: false, reason: "too_short", session_id: "x" }), "invalid_request");
});
