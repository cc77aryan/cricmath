import { getStore } from "@netlify/blobs";

const json = (status, body) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store"
    }
  });

export default async (request) => {
  const url = new URL(request.url);
  const code = (url.searchParams.get("code") || "").trim();

  if (!/^\d{6}$/.test(code)) {
    return json(400, { error: "Invalid 6-digit room code" });
  }

  const store = getStore("cricmath_rooms");
  const key = `room_${code}`;

  if (request.method === "GET") {
    const room = await store.get(key, { type: "json" });
    if (!room) {
      return json(404, { error: "Room not found" });
    }
    return json(200, { room });
  }

  if (request.method === "POST") {
    let incoming = null;
    try {
      incoming = await request.json();
    } catch (_) {
      return json(400, { error: "Invalid JSON payload" });
    }

    if (!incoming || typeof incoming !== "object") {
      return json(400, { error: "Missing room state" });
    }

    const existing = await store.get(key, { type: "json" });
    const action = incoming.action || "sync";

    if (action === "create") {
      if (existing && existing.status !== "closed") {
        return json(409, { error: "Room code already in use" });
      }
      const created = {
        ...incoming,
        code,
        status: incoming.status || "waiting",
        version: 1,
        createdAt: Date.now(),
        updatedAt: Date.now()
      };
      delete created.action;
      await store.setJSON(key, created);
      return json(200, { room: created });
    }

    if (!existing) {
      return json(404, { error: "Room not found" });
    }

    if (existing.status === "closed" && incoming.status !== "closed") {
      return json(410, { error: "Room is closed" });
    }

    const nextVersion = Number(existing.version || 0) + 1;
    const saved = {
      ...existing,
      ...incoming,
      code,
      version: nextVersion,
      updatedAt: Date.now()
    };
    delete saved.action;

    await store.setJSON(key, saved);
    return json(200, { room: saved });
  }

  if (request.method === "DELETE") {
    await store.delete(key);
    return json(200, { deleted: true });
  }

  return json(405, { error: "Method not allowed" });
};
