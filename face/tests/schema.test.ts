/** src/schema.ts: dsh's parameter DSL (a property map, `required: true` on a property) as JSON Schema for MCP. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { dshParamsToJsonSchema } from "../src/schema.ts";

describe("dshParamsToJsonSchema", () => {
  it("collects the required properties of the top level, and closes the object", () => {
    const s = dshParamsToJsonSchema({ a: { type: "string", required: true }, b: { type: "number" } }) as any;
    assert.deepEqual(s, { type: "object", properties: { a: { type: "string" }, b: { type: "number" } }, required: ["a"], additionalProperties: false });
  });

  it("does the same in nested objects and array items, keeping their own fields", () => {
    const s = dshParamsToJsonSchema({
      xs: {
        type: "array", description: "d", required: true,
        items: { type: "object", additionalProperties: false, properties: { k: { type: "string", required: true, enum: ["p", "q"] }, n: { type: "integer" } } },
      },
    }) as any;
    assert.deepEqual(s.required, ["xs"]);
    assert.equal(s.properties.xs.description, "d");
    assert.equal("required" in s.properties.xs, false);
    assert.deepEqual(s.properties.xs.items, { type: "object", additionalProperties: false, properties: { k: { type: "string", enum: ["p", "q"] }, n: { type: "integer" } }, required: ["k"] });
  });

  it("leaves out an empty required list", () => {
    assert.equal("required" in (dshParamsToJsonSchema({ a: { type: "string" } }) as object), false);
  });
});
