// face/src/schema.ts
/** dsh's tool-parameter DSL as JSON Schema. The analog and read-through tools spell their parameters as dsh did - a map
 * of properties, each that must be present marked `required: true` on itself - and dsh's `defineTool` turned that into
 * a schema. gravit-mcp has no dsh, so {@link dshParamsToJsonSchema} does it: every `required: true` becomes its
 * object's `required` list, in property order, recursively through `properties` and `items`.
 * @module
 */

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => v !== null && typeof v === "object" && !Array.isArray(v);

/** One property: its own fields without `required`, its nested object or items converted. */
function convertProperty(prop: unknown): unknown {
  if (!isObject(prop)) return prop;
  const { required: _flag, ...rest } = prop;
  const out: Json = { ...rest };
  if (isObject(rest.properties)) Object.assign(out, convertObject(rest.properties, rest));
  if (isObject(rest.items)) out.items = convertProperty(rest.items);
  return out;
}

/** An object's `properties` and its `required` list, from a property map. */
function convertObject(properties: Json, keep: Json = {}): Json {
  const props: Json = {};
  const required: string[] = [];
  for (const [name, prop] of Object.entries(properties)) {
    if (isObject(prop) && prop.required === true) required.push(name);
    props[name] = convertProperty(prop);
  }
  return { ...keep, properties: props, ...(required.length > 0 ? { required } : {}) };
}

/** A top-level parameter map as a closed object schema. */
export function dshParamsToJsonSchema(params: Json): Json {
  return { type: "object", ...convertObject(params), additionalProperties: false };
}
