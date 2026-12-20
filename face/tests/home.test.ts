/** src/home.ts: where the face keeps its records, in place of dsh's harness home. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { guardedHome, resolveHome } from "../src/home.ts";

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

describe("guardedHome", () => {
  const IN_TEST = { NODE_TEST_CONTEXT: "child-v8" };
  it("in a test process refuses a home outside the temporary directory, the default included", () => {
    assert.throws(() => guardedHome({ ...IN_TEST }), /a test never/);
    assert.throws(() => guardedHome({ ...IN_TEST, GRAVIT_HOME: "/Users/someone/.gravit-mcp" }), /a test never/);
    assert.equal(guardedHome({ ...IN_TEST, GRAVIT_HOME: join(tmpdir(), "h") }), join(tmpdir(), "h"));
  });
  it("outside a test it is resolveHome", () => {
    assert.equal(guardedHome({ GRAVIT_HOME: "/somewhere" }), "/somewhere");
  });
});
