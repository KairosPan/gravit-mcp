/** src/home.ts: where the face keeps its records, in place of dsh's harness home. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { resolveHome } from "../src/home.ts";

describe("resolveHome", () => {
  it("GRAVIT_HOME wins", () => {
    assert.equal(resolveHome({ GRAVIT_HOME: "/tmp/somewhere" }), "/tmp/somewhere");
  });
  it("a relative GRAVIT_HOME is made absolute", () => {
    assert.ok(resolveHome({ GRAVIT_HOME: "rel/home" }).startsWith("/"));
  });
  it("defaults to ~/.gravit-mcp", () => {
    assert.ok(resolveHome({}).endsWith("/.gravit-mcp"));
  });
});
