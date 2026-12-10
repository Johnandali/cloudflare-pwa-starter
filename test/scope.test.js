import test from "node:test";
import assert from "node:assert/strict";

// Example unit test: user-owned records are always filtered by the verified email.
export function notesForUser(rows, email) {
  const owner = String(email || "")
    .trim()
    .toLowerCase();
  return rows.filter((row) => String(row.email || "").toLowerCase() === owner);
}

test("notesForUser returns only the signed-in user's rows", () => {
  const rows = [
    { id: "1", email: "user-a@example.com", title: "User A" },
    { id: "2", email: "user-b@example.com", title: "User B" },
    { id: "3", email: "user-a@example.com", title: "Also User A" },
  ];
  assert.deepEqual(
    notesForUser(rows, "User-A@example.com").map((row) => row.id),
    ["1", "3"]
  );
  assert.deepEqual(notesForUser(rows, "nobody@example.com"), []);
  assert.deepEqual(notesForUser(rows, ""), []);
});
