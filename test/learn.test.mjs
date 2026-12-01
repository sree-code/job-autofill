// Saving what you type: many tabs at once must not lose anything.
import test from "node:test";
import assert from "node:assert/strict";
import { applyLearn, saveLearned } from "../src/learn.js";

const msg = (i, extra = {}) => ({ sig: `q${i}|`, answer: { label: `Question ${i}`, value: `A${i}`, url: "https://x/apply", at: "t" }, ...extra });

test("profile gaps fill, profile values change only on an edit", () => {
  let st = applyLearn({ profile: { phone: "1" } }, msg(1, { profileKey: "howHeard", onlyIfEmpty: true }));
  assert.equal(st.profile.howHeard, "A1");
  st = applyLearn(st, msg(2, { profileKey: "phone", onlyIfEmpty: true }));
  assert.equal(st.profile.phone, "1", "a gap-fill never overwrites an existing value");
  st = applyLearn(st, msg(3, { profileKey: "phone", edit: { key: "phone", from: "1", to: "A3" } }));
  assert.equal(st.profile.phone, "A3");
  assert.equal(st.learned.edits.length, 1);
});

test("twenty tabs saving at the same moment all land", async () => {
  let data = { profile: {}, learned: {} };
  // A slow fake storage: without serializing, read-modify-write would drop saves.
  const storage = {
    get: async () => { await new Promise((r) => setTimeout(r, 5)); return structuredClone(data); },
    set: async (v) => { await new Promise((r) => setTimeout(r, 5)); data = { ...data, ...structuredClone(v) }; },
  };
  await Promise.all(Array.from({ length: 20 }, (_, i) => saveLearned(msg(i, { profileKey: `k${i}` }), storage)));
  assert.equal(Object.keys(data.learned.answers).length, 20);
  assert.equal(Object.keys(data.profile).length, 20);
});
