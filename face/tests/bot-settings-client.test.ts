import test from "node:test";
import assert from "node:assert/strict";
import { botModelChoices, botSettingsPayload, normalizeBotModel } from "../client/js/wire/botSettings.js";

test("empty model inherits the default; explicit routes follow the saved bot grammar", () => {
  assert.equal(normalizeBotModel("  "), null);
  assert.equal(normalizeBotModel(" local/model-v2:latest "), "local/model-v2:latest");
  assert.throws(() => normalizeBotModel("claude"), /provider\/model/);
  assert.throws(() => normalizeBotModel("router/vendor/model"), /one slash/);
  assert.throws(() => normalizeBotModel("provider/model with spaces"), /provider\/model/);
});

test("catalog suggestions contain only routes the bot settings endpoint accepts", () => {
  assert.deepEqual(botModelChoices({ groups: [
    { id: "local", name: "Local", models: [{ id: "small", name: "Small model" }] },
    { id: "router", models: [{ id: "vendor/large" }] },
    { id: "unavailable" },
  ], failures: [{ id: "offline" }] }), [
    { value: "local/small", label: "Local · Small model" },
  ]);
  assert.deepEqual(botModelChoices(null), []);
});

test("settings saves carry the viewed revision and explicitly clear model inheritance", () => {
  assert.deepEqual(botSettingsPayload({ id: "research", revision: "viewed-revision", allow: ["read"] }, {
    name: " Researcher ", description: " Evidence first ", model: "", soul: "Identity\n\nDetails.",
  }), { id: "research", revision: "viewed-revision", name: "Researcher", description: "Evidence first", model: null, soul: "Identity\n\nDetails." });
});
