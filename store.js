const PROFILE_KEY = "cm_profile_v1";
const TAB_SESSION_KEY = "cm_tab_session_v1";
const LB_KEY = "cm_leaderboard_v1";
const ROOM_PREFIX = "cm_room_";

const DEFAULT_LEADERBOARD = [
  { username: "NightBot AI", wins: 0, losses: 0 },
  { username: "Aryan", wins: 0, losses: 0 }
];

function createSessionId() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return `tab_${crypto.randomUUID().slice(0, 12)}`;
  }
  return `tab_${Math.random().toString(36).slice(2, 10)}_${Date.now().toString(36)}`;
}

export function getTabSessionId() {
  try {
    let sid = window.sessionStorage.getItem(TAB_SESSION_KEY);
    if (!sid) {
      sid = createSessionId();
      window.sessionStorage.setItem(TAB_SESSION_KEY, sid);
    }
    return sid;
  } catch (_) {
    return createSessionId();
  }
}

export function loadOrCreateProfile() {
  const sid = getTabSessionId();
  try {
    const raw = localStorage.getItem(PROFILE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed.username === "string") {
        return {
          uid: sid,
          username: parsed.username
        };
      }
    }
  } catch (_) {}

  return {
    uid: sid,
    username: ""
  };
}

export function saveProfile(profile) {
  try {
    localStorage.setItem(
      PROFILE_KEY,
      JSON.stringify({
        username: profile.username
      })
    );
  } catch (_) {}
}

export function loadLeaderboard() {
  try {
    const raw = localStorage.getItem(LB_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed;
      }
    }
  } catch (_) {}
  return DEFAULT_LEADERBOARD.map((x) => ({ ...x }));
}

export function saveLeaderboardLocal(list) {
  try {
    localStorage.setItem(LB_KEY, JSON.stringify(list));
  } catch (_) {}
}

export function recordMatchResult(currentList, winnerName, loserName) {
  const list = Array.isArray(currentList)
    ? currentList.map((x) => ({ ...x }))
    : DEFAULT_LEADERBOARD.map((x) => ({ ...x }));

  const ensureEntry = (name) => {
    const clean = String(name || "").trim();
    if (!clean) return null;
    let found = list.find((item) => item.username.toLowerCase() === clean.toLowerCase());
    if (!found) {
      found = { username: clean, wins: 0, losses: 0 };
      list.push(found);
    }
    return found;
  };

  const w = ensureEntry(winnerName);
  const l = ensureEntry(loserName);
  if (w) w.wins += 1;
  if (l) l.losses += 1;

  saveLeaderboardLocal(list);
  return list;
}

export async function fetchOnlineLeaderboard() {
  try {
    const res = await fetch("/.netlify/functions/leaderboard", { cache: "no-store" });
    if (!res.ok) return null;
    const data = await res.json();
    if (Array.isArray(data.leaderboard)) {
      saveLeaderboardLocal(data.leaderboard);
      return data.leaderboard;
    }
  } catch (_) {}
  return null;
}

export async function pushOnlineMatchResult(winnerName, loserName) {
  try {
    const res = await fetch("/.netlify/functions/leaderboard", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ winnerName, loserName })
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (Array.isArray(data.leaderboard)) {
      saveLeaderboardLocal(data.leaderboard);
      return data.leaderboard;
    }
  } catch (_) {}
  return null;
}

export class RoomSyncClient {
  constructor() {
    this.bc = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("cricmath_rooms_v1") : null;
  }

  localKey(code) {
    return `${ROOM_PREFIX}${code}`;
  }

  readLocal(code) {
    try {
      const raw = localStorage.getItem(this.localKey(code));
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  }

  writeLocal(code, room) {
    try {
      if (!room) {
        localStorage.removeItem(this.localKey(code));
      } else {
        localStorage.setItem(this.localKey(code), JSON.stringify(room));
      }
      if (this.bc) {
        this.bc.postMessage({ type: "room_update", code, room });
      }
    } catch (_) {}
  }

  deleteLocal(code) {
    try {
      localStorage.removeItem(this.localKey(code));
      if (this.bc) {
        this.bc.postMessage({ type: "room_delete", code });
      }
    } catch (_) {}
  }

  async createOrSaveRoom(code, room) {
    this.writeLocal(code, room);
    try {
      const res = await fetch(`/.netlify/functions/room?code=${encodeURIComponent(code)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(room)
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data && data.room) {
        this.writeLocal(code, data.room);
        return { room: data.room, online: true, ok: true };
      }
      return {
        room,
        online: res.status !== 404,
        ok: false,
        status: res.status,
        error: data?.error || `Request failed (${res.status})`
      };
    } catch (err) {
      return { room, online: false, ok: false, error: err?.message || "Network error" };
    }
  }

  async getRoom(code) {
    try {
      const res = await fetch(`/.netlify/functions/room?code=${encodeURIComponent(code)}`, {
        cache: "no-store"
      });
      if (res.ok) {
        const data = await res.json().catch(() => ({}));
        if (data && data.room) {
          this.writeLocal(code, data.room);
          return { room: data.room, found: true, closed: data.room.status === "closed", online: true };
        }
        return { room: null, found: false, closed: false, online: true };
      }
      if (res.status === 404) {
        return { room: null, found: false, closed: false, online: true };
      }
      if (res.status === 410) {
        return { room: null, found: true, closed: true, online: true };
      }
      return { room: null, found: false, closed: false, online: true, status: res.status };
    } catch (_) {
      const local = this.readLocal(code);
      return {
        room: local,
        found: Boolean(local),
        closed: local?.status === "closed",
        online: false
      };
    }
  }

  async removeRoom(code) {
    this.deleteLocal(code);
    try {
      await fetch(`/.netlify/functions/room?code=${encodeURIComponent(code)}`, {
        method: "DELETE"
      });
    } catch (_) {}
  }

  subscribe(code, onUpdate, intervalMs = 1200) {
    let stopped = false;

    const onStorage = (e) => {
      if (e.key === this.localKey(code)) {
        onUpdate(e.newValue ? JSON.parse(e.newValue) : null);
      }
    };
    window.addEventListener("storage", onStorage);

    const onBc = (event) => {
      const msg = event.data;
      if (!msg || msg.code !== code) return;
      if (msg.type === "room_update") onUpdate(msg.room);
      if (msg.type === "room_delete") onUpdate(null);
    };
    if (this.bc) this.bc.addEventListener("message", onBc);

    const poll = async () => {
      if (stopped) return;
      const result = await this.getRoom(code);
      if (stopped) return;
      if (result.online && result.closed) {
        onUpdate({ code, status: "closed" });
        return;
      }
      if (result.room) {
        onUpdate(result.room);
      }
    };

    poll();
    const timer = setInterval(poll, intervalMs);

    return () => {
      stopped = true;
      clearInterval(timer);
      window.removeEventListener("storage", onStorage);
      if (this.bc) this.bc.removeEventListener("message", onBc);
    };
  }
}