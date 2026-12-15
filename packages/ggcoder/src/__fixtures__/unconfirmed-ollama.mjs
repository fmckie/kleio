// Keep the real gateway reachable, but don't let a developer's Ollama win discovery.
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.origin !== "http://127.0.0.1:11434") return realFetch(input, init);
  if (url.pathname === "/v1/models") return Response.json({ data: [{ id: "unconfirmed" }] });
  if (url.pathname === "/api/ps") return Response.json({ models: [] });
  return new Response(null, { status: 503 });
};
