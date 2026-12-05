// The real-load test's script (news-imports.test.ts): run by tsx as `npm run market` runs the Market, under Node's own ESM, it loads the
// core and then the server, builds nothing, starts nothing and asks nothing, and says so. A graph that enters us-quotes.ts's import cycle
// at us-quotes.ts throws here, where vitest's module runner does not
await import("../../src/core.ts");
await import("../../src/server.ts");
console.log("loaded");
