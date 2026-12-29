import { getStore } from "@netlify/blobs";

const DEFAULT_BOARD = [
  { username: "NightBot AI", wins: 0, losses: 0 },
  { username: "Aryan", wins: 0, losses: 0 }
];

const json = (status, body) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store"
    }
  });

function applyResult(list, winnerName, loserName) {
  const next = Array.isArray(list) ? list.map((x) => ({ ...x })) : DEFAULT_BOARD.map((x) => ({ ...x }));
  const upsert = (name) => {
    const clean = String(name || "").trim().slice(0, 15);
    if (!clean) return null;
    let entry = next.find((row) => row.username.toLowerCase() === clean.toLowerCase());
    if (!entry) {
      entry = { username: clean, wins: 0, losses: 0 };
      next.push(entry);
    }
    return entry;
  };

  const w = upsert(winnerName);
  const l = upsert(loserName);
  if (w) w.wins += 1;
  if (l) l.losses += 1;

  return next.sort((a, b) => b.wins - a.wins || a.losses - b.losses);
}

export default async (request) => {
  const store = getStore("cricmath_leaderboard");
  const key = "global_v1";

  if (request.method === "GET") {
    const board = (await store.get(key, { type: "json" })) || DEFAULT_BOARD;
    return json(200, { leaderboard: board });
  }

  if (request.method === "POST") {
    let payload = null;
    try {
      payload = await request.json();
    } catch (_) {
      return json(400, { error: "Invalid JSON" });
    }

    const current = (await store.get(key, { type: "json" })) || DEFAULT_BOARD;
    const updated = applyResult(current, payload?.winnerName, payload?.loserName);
    await store.setJSON(key, updated);
    return json(200, { leaderboard: updated });
  }

  return json(405, { error: "Method not allowed" });
};
