import {
  ALLOWED_PICKS,
  SUPER_OVER_PICKS,
  PICK_WINDOW_MS,
  BALL_REVEAL_MS,
  OVER_BALLS,
  SUPER_OVER_MAX_OUTS,
  sanitizeUsername,
  normalizeOvers,
  normalizeOuts,
  generateRoomCode,
  isValidRoomCode,
  isEvenFirstDigit,
  resolveBattingOrderFromCode,
  subtractRuns,
  bigMinusSmallPair,
  resolveBall,
  formatOvers,
  determineWinner
} from "./rules.js";
import { sound } from "./audio.js";
import { StadiumRenderer } from "./stadium.js";
import {
  loadOrCreateProfile,
  saveProfile,
  loadLeaderboard,
  recordMatchResult,
  fetchOnlineLeaderboard,
  pushOnlineMatchResult,
  RoomSyncClient
} from "./store.js";

const $ = (id) => document.getElementById(id);

const screens = {
  auth: $("screen-auth"),
  lobby: $("screen-lobby"),
  waiting: $("screen-waiting"),
  match: $("screen-match")
};

const el = {
  modeBadge: $("mode-badge"),
  errorBanner: $("error-banner"),
  usernameForm: $("username-form"),
  usernameInput: $("username-input"),
  authError: $("auth-error"),
  lobbyPlayerName: $("lobby-player-name"),
  btnSwitchPlayer: $("btn-switch-player"),
  btnCreateRoom: $("btn-create-room"),
  btnPlayAi: $("btn-play-ai"),
  joinForm: $("join-form"),
  joinCodeInput: $("join-code-input"),
  lobbyError: $("lobby-error"),
  leaderboardList: $("leaderboard-list"),
  btnLeaveWaiting: $("btn-leave-waiting"),
  waitingCode: $("waiting-code"),
  waitingOrderHint: $("waiting-order-hint"),
  btnCopyCode: $("btn-copy-code"),
  btnShareLink: $("btn-share-link"),
  waitingStatus: $("waiting-status"),
  scoreboard: $("scoreboard"),
  sbRoleBadge: $("sb-role-badge"),
  sbBattingName: $("sb-batting-name"),
  sbScore: $("sb-score"),
  sbOvers: $("sb-overs"),
  sbTarget: $("sb-target"),
  sbThisOver: $("sb-this-over"),
  timerBar: $("timer-bar"),
  stadiumCanvas: $("stadium-canvas"),
  resultPill: $("result-pill"),
  overlay: $("countdown-overlay"),
  overlayTitle: $("overlay-title"),
  overlaySub: $("overlay-sub"),
  overlayActions: $("overlay-actions"),
  pickStatus: $("pick-status"),
  numberPad: $("number-pad"),
  btnForfeit: $("btn-forfeit"),
  muteBtns: [$("btn-mute-lobby"), $("btn-mute-waiting"), $("btn-mute-match")]
};

const profile = loadOrCreateProfile();
let leaderboard = loadLeaderboard();
const roomClient = new RoomSyncClient();
const stadium = new StadiumRenderer(el.stadiumCanvas);

let selectedOvers = 2;
let selectedOuts = 2;
let activeRoomCode = null;
let unsubscribeRoom = null;
let roomPollLock = false;
let lastAnimatedBallSeq = 0;
const recordedMatchIds = new Set();

let matchMode = null; // "ai" | "room"
let aiState = null;
let timerInterval = null;
let currentDeadline = 0;
let lastTickSec = -1;
let selectedPick = null;
let revealTimeout = null;
let currentRoomState = null;

function showScreen(name) {
  Object.entries(screens).forEach(([key, node]) => {
    node.classList.toggle("active", key === name);
  });
  if (name === "match") {
    stadium.startLoop();
  } else {
    stadium.stopLoop();
  }
}

function showError(msg) {
  el.errorBanner.textContent = msg;
  el.errorBanner.classList.remove("hidden");
  clearTimeout(showError._t);
  showError._t = setTimeout(() => el.errorBanner.classList.add("hidden"), 3500);
}

function updateMuteIcons() {
  const icon = sound.isMuted() ? "🔇" : "🔊";
  el.muteBtns.forEach((b) => {
    if (b) b.textContent = icon;
  });
}

function renderLeaderboard() {
  el.leaderboardList.innerHTML = "";
  const sorted = [...leaderboard].sort((a, b) => b.wins - a.wins || a.losses - b.losses);
  sorted.forEach((entry) => {
    const li = document.createElement("li");
    const nameSpan = document.createElement("span");
    nameSpan.className = "lb-name";
    nameSpan.textContent = entry.username;
    const recSpan = document.createElement("span");
    recSpan.className = "lb-record";
    recSpan.textContent = `${entry.wins}W / ${entry.losses}L`;
    li.append(nameSpan, recSpan);
    el.leaderboardList.appendChild(li);
  });
}

async function refreshLeaderboard() {
  const online = await fetchOnlineLeaderboard();
  if (online) {
    leaderboard = online;
  }
  renderLeaderboard();
}

async function commitMatchOutcome(matchKey, winnerName, loserName) {
  if (!matchKey || recordedMatchIds.has(matchKey)) return;
  recordedMatchIds.add(matchKey);
  leaderboard = recordMatchResult(leaderboard, winnerName, loserName);
  renderLeaderboard();
  const updated = await pushOnlineMatchResult(winnerName, loserName);
  if (updated) {
    leaderboard = updated;
    renderLeaderboard();
  }
}

function activePickPool(isSuperOver) {
  return isSuperOver ? SUPER_OVER_PICKS : ALLOWED_PICKS;
}

function buildNumberPad(allowed = ALLOWED_PICKS, disabled = false) {
  el.numberPad.innerHTML = "";
  allowed.forEach((num) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "num-btn" + (selectedPick === num ? " selected" : "");
    btn.textContent = String(num);
    btn.disabled = disabled;
    btn.addEventListener("click", () => handlePickClick(num));
    el.numberPad.appendChild(btn);
  });
}

function clearTimers() {
  if (timerInterval) {
    clearInterval(timerInterval);
    timerInterval = null;
  }
  if (revealTimeout) {
    clearTimeout(revealTimeout);
    revealTimeout = null;
  }
}

function startDeadlineTimer(deadlineMs, durationMs, onTimeout) {
  if (timerInterval) clearInterval(timerInterval);
  currentDeadline = deadlineMs;
  lastTickSec = Math.ceil(Math.max(0, deadlineMs - Date.now()) / 1000);

  const tick = () => {
    const rem = Math.max(0, currentDeadline - Date.now());
    const frac = Math.min(1, Math.max(0, rem / Math.max(1, durationMs)));
    el.timerBar.style.transform = `scaleX(${frac})`;

    const sec = Math.ceil(rem / 1000);
    if (sec < lastTickSec && sec > 0 && sec <= 2) {
      sound.timerTick(true);
    }
    lastTickSec = sec;

    if (rem <= 0) {
      clearInterval(timerInterval);
      timerInterval = null;
      onTimeout();
    }
  };

  tick();
  timerInterval = setInterval(tick, 60);
}

function hideOverlay() {
  el.overlay.classList.add("hidden");
  el.overlayActions.innerHTML = "";
}

function showOverlay(title, sub, buttons = []) {
  el.overlayTitle.textContent = title;
  el.overlaySub.textContent = sub;
  el.overlayActions.innerHTML = "";
  buttons.forEach(({ label, className, onClick }) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = `btn ${className}`;
    b.textContent = label;
    b.addEventListener("click", onClick);
    el.overlayActions.appendChild(b);
  });
  el.overlay.classList.remove("hidden");
}

function showResultPill(text, isOut = false) {
  el.resultPill.textContent = text;
  el.resultPill.classList.toggle("out", isOut);
  el.resultPill.classList.remove("hidden");
}

function hideResultPill() {
  el.resultPill.classList.add("hidden");
}

function startAiMatch() {
  matchMode = "ai";
  clearTimers();
  hideOverlay();
  hideResultPill();
  stadium.setIdle();

  const overs = normalizeOvers(selectedOvers);
  const maxWickets = normalizeOuts(selectedOuts);
  const playerBatsFirst = Math.random() < 0.5;

  aiState = {
    matchId: `ai_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    overs,
    maxWickets,
    maxBalls: overs * OVER_BALLS,
    innings: 1,
    isSuperOver: false,
    firstBatter: playerBatsFirst ? "player" : "ai",
    secondBatter: playerBatsFirst ? "ai" : "player",
    currentBatter: playerBatsFirst ? "player" : "ai",
    innings1Runs: 0,
    innings2Runs: 0,
    runs: 0,
    wickets: 0,
    balls: 0,
    thisOver: [],
    target: null,
    awaitingPick: true
  };

  showScreen("match");
  renderAiHud();
  beginAiBall();
}

function renderAiHud() {
  if (!aiState) return;
  const isPlayerBatting = aiState.currentBatter === "player";
  const maxWickets = aiState.isSuperOver ? SUPER_OVER_MAX_OUTS : aiState.maxWickets;
  el.sbRoleBadge.textContent = isPlayerBatting ? "BATTING" : "BOWLING";
  el.sbRoleBadge.classList.toggle("bowling", !isPlayerBatting);
  el.sbBattingName.textContent = isPlayerBatting ? profile.username : "NightBot AI";
  el.sbScore.textContent = `${aiState.runs}/${aiState.wickets} (${maxWickets} max)`;

  const oversTotal = aiState.isSuperOver ? "1" : String(aiState.overs);
  el.sbOvers.textContent = `(${formatOvers(aiState.balls)}/${oversTotal})`;

  if (aiState.innings === 2 && aiState.target !== null) {
    const need = Math.max(0, aiState.target - aiState.runs);
    const ballsLeft = Math.max(0, aiState.maxBalls - aiState.balls);
    el.sbTarget.textContent = `Need ${need} in ${ballsLeft}b`;
    el.scoreboard.classList.toggle("tension-amber", need <= 10 || ballsLeft <= 3);
  } else {
    el.sbTarget.textContent = aiState.isSuperOver ? "SUPER OVER" : "1st Innings";
    el.scoreboard.classList.toggle("tension-amber", aiState.isSuperOver);
  }

  el.sbThisOver.textContent = `OVER: ${aiState.thisOver.length ? aiState.thisOver.join(" ") : "—"}`;
}

function beginAiBall() {
  if (!aiState) return;
  selectedPick = null;
  aiState.awaitingPick = true;
  hideResultPill();
  const allowed = activePickPool(aiState.isSuperOver);
  el.pickStatus.textContent =
    aiState.currentBatter === "player"
      ? "Your turn to BAT — pick a number!"
      : "Your turn to BOWL — guess NightBot's number!";
  buildNumberPad(allowed, false);
  stadium.triggerBowling(700);
  sound.ballRelease();

  startDeadlineTimer(Date.now() + PICK_WINDOW_MS, PICK_WINDOW_MS, () => {
    if (!aiState || !aiState.awaitingPick) return;
    resolveAiBall(null);
  });
}

function resolveAiBall(playerPick) {
  if (!aiState) return;
  aiState.awaitingPick = false;
  const allowed = activePickPool(aiState.isSuperOver);
  const aiPick = allowed[Math.floor(Math.random() * allowed.length)];

  const isPlayerBatting = aiState.currentBatter === "player";
  const batterPick = isPlayerBatting ? playerPick : aiPick;
  const bowlerPick = isPlayerBatting ? aiPick : playerPick;

  const outcome = resolveBall(batterPick, bowlerPick, aiState.isSuperOver);
  const pair = bigMinusSmallPair(playerPick, aiPick);

  aiState.balls += 1;

  if (outcome.isOut) {
    aiState.wickets += 1;
    aiState.runs = subtractRuns(aiState.runs, outcome.penalty || 0, false);
    aiState.thisOver.push("W");
    sound.wicketClatter();
  } else {
    aiState.runs += pair.diff;
    aiState.thisOver.push(pair.text);
    if (pair.diff >= 4) {
      sound.batHit(1.3);
      sound.boundaryCheer(pair.diff === 10);
    } else if (pair.diff > 0) {
      sound.batHit(1);
    }
  }

  if (aiState.thisOver.length > 6) aiState.thisOver = aiState.thisOver.slice(-6);
  stadium.triggerOutcome(outcome, BALL_REVEAL_MS - 200);
  showResultPill(
    outcome.isOut
      ? `OUT (${pair.text} = ${pair.diff})`
      : `+${pair.diff} (${pair.text})`,
    outcome.isOut
  );
  renderAiHud();

  revealTimeout = setTimeout(() => {
    advanceAiAfterBall();
  }, BALL_REVEAL_MS);
}

function advanceAiAfterBall() {
  if (!aiState) return;

  const maxWickets = aiState.isSuperOver ? SUPER_OVER_MAX_OUTS : aiState.maxWickets;
  const chased = aiState.innings === 2 && aiState.target !== null && aiState.runs >= aiState.target;
  const inningsDone = aiState.balls >= aiState.maxBalls || aiState.wickets >= maxWickets || chased;

  if (!inningsDone) {
    beginAiBall();
    return;
  }

  if (aiState.innings === 1) {
    aiState.innings1Runs = aiState.runs;
    aiState.innings = 2;
    aiState.currentBatter = aiState.secondBatter;
    aiState.target = aiState.innings1Runs + 1;
    aiState.runs = 0;
    aiState.wickets = 0;
    aiState.balls = 0;
    aiState.thisOver = [];
    renderAiHud();
    showOverlay(
      "INNINGS BREAK",
      `Target: ${aiState.target} runs (${aiState.maxWickets} outs max)`,
      [{
        label: "Start Chase",
        className: "btn-primary",
        onClick: () => {
          hideOverlay();
          beginAiBall();
        }
      }]
    );
    return;
  }

  aiState.innings2Runs = aiState.runs;
  const res = determineWinner(
    aiState.innings1Runs,
    aiState.innings2Runs,
    aiState.firstBatter,
    aiState.secondBatter
  );

  if (res.isTie && !aiState.isSuperOver) {
    aiState.isSuperOver = true;
    aiState.innings = 1;
    aiState.maxBalls = OVER_BALLS;
    aiState.currentBatter = aiState.firstBatter;
    aiState.target = null;
    aiState.runs = 0;
    aiState.wickets = 0;
    aiState.balls = 0;
    aiState.thisOver = [];
    renderAiHud();
    showOverlay(
      "SUPER OVER!",
      "Scores tied! Only 4, 6 & 10 allowed. 2 wickets ends the over.",
      [{
        label: "Play Super Over",
        className: "btn-primary",
        onClick: () => {
          hideOverlay();
          beginAiBall();
        }
      }]
    );
    return;
  }

  const playerWon = res.winnerUid === "player";
  sound.matchResult(playerWon);
  if (!res.isTie) {
    commitMatchOutcome(
      aiState.matchId,
      playerWon ? profile.username : "NightBot AI",
      playerWon ? "NightBot AI" : profile.username
    );
  }

  showOverlay(
    res.isTie ? "MATCH TIED!" : playerWon ? "YOU WON!" : "NIGHTBOT WINS",
    `1st Innings: ${aiState.innings1Runs} · 2nd Innings: ${aiState.innings2Runs}`,
    [
      { label: "Play Again", className: "btn-primary", onClick: () => startAiMatch() },
      { label: "Lobby", className: "btn-secondary", onClick: () => exitToLobby() }
    ]
  );
}

function createRoomState(code, overs, maxWickets) {
  const hostBatsFirst = isEvenFirstDigit(code);
  return {
    matchId: `rm_${code}_${Date.now()}`,
    code,
    version: 1,
    overs: normalizeOvers(overs),
    maxWickets: normalizeOuts(maxWickets),
    isSuperOver: false,
    status: "waiting",
    forfeitedBy: null,
    host: { uid: profile.uid, name: profile.username },
    guest: null,
    firstBatterUid: hostBatsFirst ? profile.uid : null,
    secondBatterUid: hostBatsFirst ? null : profile.uid,
    currentBatterUid: null,
    innings: 1,
    runs: 0,
    wickets: 0,
    balls: 0,
    innings1Runs: 0,
    innings2Runs: 0,
    target: null,
    thisOver: [],
    picks: {},
    pickDeadline: Date.now() + PICK_WINDOW_MS,
    ballSeq: 0,
    lastOutcome: null,
    updatedAt: Date.now()
  };
}

async function createMultiplayerRoom() {
  el.lobbyError.textContent = "";

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const code = generateRoomCode();
    const room = {
      ...createRoomState(code, selectedOvers, selectedOuts),
      action: "create"
    };

    const res = await roomClient.createOrSaveRoom(code, room);
    if (res.ok && res.room) {
      activeRoomCode = code;
      lastAnimatedBallSeq = 0;
      enterWaitingRoom(res.room, res.online);
      return;
    }

    if (res.status !== 409) {
      el.lobbyError.textContent = res.error || "Could not create room on server.";
      return;
    }
  }

  el.lobbyError.textContent = "Could not generate a free room code. Try again.";
}

async function joinMultiplayerRoom(rawCode) {
  const code = String(rawCode || "").trim();
  if (!/^\d{6}$/.test(code) && !isValidRoomCode(code)) {
    el.lobbyError.textContent = "Enter a valid 6-digit room code.";
    return;
  }

  el.lobbyError.textContent = "";
  const lookup = await roomClient.getRoom(code);

  if (!lookup.found || !lookup.room) {
    el.lobbyError.textContent = lookup.online === false
      ? "Cannot reach room server. Open the live Netlify site."
      : "Room not found. Check the 6-digit code.";
    return;
  }

  if (lookup.closed || lookup.room.status === "closed") {
    el.lobbyError.textContent = "This room was closed.";
    return;
  }

  const room = lookup.room;
  if (room.status === "finished" || room.status === "forfeited") {
    el.lobbyError.textContent = "This match has already ended.";
    return;
  }

  const isHost = room.host && room.host.uid === profile.uid;
  const isGuest = room.guest && room.guest.uid === profile.uid;

  if (!isHost && !isGuest) {
    if (room.guest) {
      el.lobbyError.textContent = "This room is already full.";
      return;
    }
    room.guest = { uid: profile.uid, name: profile.username };
    const [first, second] = resolveBattingOrderFromCode(code, room.host.uid, room.guest.uid);
    room.firstBatterUid = first;
    room.secondBatterUid = second;
    room.currentBatterUid = first;
    room.status = "playing";
    room.pickDeadline = Date.now() + PICK_WINDOW_MS;
    room.picks = {};
    const saved = await roomClient.createOrSaveRoom(code, room);
    if (!saved.ok) {
      el.lobbyError.textContent = saved.error || "Could not join room.";
      return;
    }
    activeRoomCode = code;
    lastAnimatedBallSeq = saved.room.ballSeq || 0;
    matchMode = "room";
    subscribeToRoom(code);
    syncRoomToUi(saved.room);
    return;
  }

  activeRoomCode = code;
  lastAnimatedBallSeq = room.ballSeq || 0;
  matchMode = "room";
  subscribeToRoom(code);
  syncRoomToUi(room);
}

function enterWaitingRoom(room, isOnline) {
  el.waitingCode.textContent = room.code;
  const hostFirst = isEvenFirstDigit(room.code);
  el.waitingOrderHint.textContent = hostFirst
    ? `Even first digit: You bat first · ${room.overs} ov / ${room.maxWickets} outs`
    : `Odd first digit: Opponent bats first · ${room.overs} ov / ${room.maxWickets} outs`;
  el.waitingStatus.textContent = isOnline
    ? "Room live online — waiting for opponent to join…"
    : "Room ready (local sync) — waiting for opponent to join…";
  showScreen("waiting");
  matchMode = "room";
  subscribeToRoom(room.code);
}

function subscribeToRoom(code) {
  if (unsubscribeRoom) unsubscribeRoom();
  unsubscribeRoom = roomClient.subscribe(code, (room) => {
    if (!room) return;
    if (room.status === "closed") {
      showError("Room was closed.");
      exitToLobby();
      return;
    }
    syncRoomToUi(room);
  });
}

function resolveRoomBallState(room) {
  const batterUid = room.currentBatterUid;
  const bowlerUid = batterUid === room.host.uid ? room.guest.uid : room.host.uid;
  const picks = room.picks || {};
  const batterPick = picks[batterUid] ?? null;
  const bowlerPick = picks[bowlerUid] ?? null;

  const outcome = resolveBall(batterPick, bowlerPick, Boolean(room.isSuperOver));
  const pair = bigMinusSmallPair(batterPick, bowlerPick);

  room.balls += 1;
  room.ballSeq = (room.ballSeq || 0) + 1;

  if (outcome.isOut) {
    room.wickets += 1;
    room.runs = subtractRuns(room.runs, outcome.penalty || 0, false);
    room.thisOver.push("W");
  } else {
    room.runs += pair.diff;
    room.thisOver.push(pair.text);
  }
  if (room.thisOver.length > 6) {
    room.thisOver = room.thisOver.slice(-6);
  }

  room.lastOutcome = {
    ...outcome,
    runs: pair.diff,
    label: outcome.isOut
      ? `OUT (${pair.text} = ${pair.diff})`
      : `+${pair.diff} (${pair.text})`,
    batterPick,
    bowlerPick,
    seq: room.ballSeq
  };
  room.picks = {};

  const maxBalls = room.isSuperOver ? OVER_BALLS : normalizeOvers(room.overs) * OVER_BALLS;
  const maxWickets = room.isSuperOver ? SUPER_OVER_MAX_OUTS : normalizeOuts(room.maxWickets);
  const chased = room.innings === 2 && room.target !== null && room.runs >= room.target;
  const inningsDone = room.balls >= maxBalls || room.wickets >= maxWickets || chased;

  if (!inningsDone) {
    room.pickDeadline = Date.now() + PICK_WINDOW_MS;
    return room;
  }

  if (room.innings === 1) {
    room.innings1Runs = room.runs;
    room.innings = 2;
    room.currentBatterUid = room.secondBatterUid;
    room.target = room.innings1Runs + 1;
    room.runs = 0;
    room.wickets = 0;
    room.balls = 0;
    room.thisOver = [];
    room.pickDeadline = Date.now() + PICK_WINDOW_MS;
    return room;
  }

  room.innings2Runs = room.runs;
  const res = determineWinner(
    room.innings1Runs,
    room.innings2Runs,
    room.firstBatterUid,
    room.secondBatterUid
  );

  if (res.isTie && !room.isSuperOver) {
    room.isSuperOver = true;
    room.innings = 1;
    room.currentBatterUid = room.firstBatterUid;
    room.target = null;
    room.runs = 0;
    room.wickets = 0;
    room.balls = 0;
    room.innings1Runs = 0;
    room.innings2Runs = 0;
    room.thisOver = [];
    room.pickDeadline = Date.now() + PICK_WINDOW_MS;
    return room;
  }

  room.status = "finished";
  room.winnerUid = res.winnerUid;
  room.isTie = res.isTie;
  return room;
}

async function submitRoomPick(num) {
  if (!activeRoomCode || roomPollLock) return;
  roomPollLock = true;
  try {
    const latest = await roomClient.getRoom(activeRoomCode);
    const room = latest.room || currentRoomState;
    if (!room || room.status !== "playing" || !room.host || !room.guest) return;

    room.picks = room.picks || {};
    if (room.picks[profile.uid] !== undefined) return;

    selectedPick = num;
    buildNumberPad(activePickPool(room.isSuperOver), true);
    el.pickStatus.textContent = `Locked in ${num}. Waiting for opponent…`;

    room.picks[profile.uid] = num;
    const bothPicked =
      room.picks[room.host.uid] !== undefined && room.picks[room.guest.uid] !== undefined;

    if (bothPicked) {
      resolveRoomBallState(room);
    }

    room.version = (room.version || 0) + 1;
    const saved = await roomClient.createOrSaveRoom(activeRoomCode, room);
    if (saved.room) {
      syncRoomToUi(saved.room);
    }
  } finally {
    roomPollLock = false;
  }
}

async function handleRoomPickTimeout(room) {
  if (!activeRoomCode || !room || room.status !== "playing" || !room.host || !room.guest) return;
  if (roomPollLock) return;
  roomPollLock = true;
  try {
    const latest = await roomClient.getRoom(activeRoomCode);
    const live = latest.room;
    if (!live || live.status !== "playing" || !live.host || !live.guest) return;
    if (Date.now() < (live.pickDeadline || 0)) return;

    const picks = live.picks || {};
    const hostDone = picks[live.host.uid] !== undefined;
    const guestDone = picks[live.guest.uid] !== undefined;
    if (hostDone && guestDone) return;

    live.picks = {
      [live.host.uid]: hostDone ? picks[live.host.uid] : null,
      [live.guest.uid]: guestDone ? picks[live.guest.uid] : null
    };

    resolveRoomBallState(live);
    live.version = (live.version || 0) + 1;
    const saved = await roomClient.createOrSaveRoom(activeRoomCode, live);
    if (saved.room) {
      syncRoomToUi(saved.room);
    }
  } finally {
    roomPollLock = false;
  }
}

async function forfeitActiveRoom() {
  if (matchMode === "room" && activeRoomCode) {
    const latest = await roomClient.getRoom(activeRoomCode);
    const room = latest.room || currentRoomState;
    if (room && room.status === "playing" && room.host && room.guest) {
      const winnerUid = room.host.uid === profile.uid ? room.guest.uid : room.host.uid;
      room.status = "forfeited";
      room.forfeitedBy = profile.uid;
      room.winnerUid = winnerUid;
      room.version = (room.version || 0) + 1;
      await roomClient.createOrSaveRoom(activeRoomCode, room);
    } else if (room && room.status === "waiting") {
      await roomClient.removeRoom(activeRoomCode);
    }
  }
  exitToLobby();
}

function playOutcomeAudioAndCanvas(outcome) {
  if (!outcome) return;
  if (outcome.isOut) {
    sound.wicketClatter();
  } else if (outcome.runs >= 4) {
    sound.batHit(1.3);
    sound.boundaryCheer(outcome.runs === 10);
  } else if (outcome.runs > 0) {
    sound.batHit(1);
  }
  stadium.triggerOutcome(outcome, BALL_REVEAL_MS - 200);
}

function syncRoomToUi(room) {
  currentRoomState = room;
  if (!room) return;

  if (room.status === "waiting") {
    showScreen("waiting");
    return;
  }

  showScreen("match");

  const maxWickets = room.isSuperOver ? SUPER_OVER_MAX_OUTS : normalizeOuts(room.maxWickets);
  const oversTotal = room.isSuperOver ? "1" : String(normalizeOvers(room.overs));
  const maxBalls = room.isSuperOver ? OVER_BALLS : normalizeOvers(room.overs) * OVER_BALLS;
  const isBatting = room.currentBatterUid === profile.uid;
  const batterName =
    room.host && room.currentBatterUid === room.host.uid
      ? room.host.name
      : room.guest?.name || "Opponent";

  el.sbRoleBadge.textContent = isBatting ? "BATTING" : "BOWLING";
  el.sbRoleBadge.classList.toggle("bowling", !isBatting);
  el.sbBattingName.textContent = batterName;
  el.sbScore.textContent = `${room.runs}/${room.wickets} (${maxWickets} max)`;
  el.sbOvers.textContent = `(${formatOvers(room.balls)}/${oversTotal})`;

  if (room.innings === 2 && room.target !== null) {
    const need = Math.max(0, room.target - room.runs);
    const ballsLeft = Math.max(0, maxBalls - room.balls);
    el.sbTarget.textContent = `Need ${need} in ${ballsLeft}b`;
    el.scoreboard.classList.toggle("tension-amber", need <= 10 || ballsLeft <= 3);
  } else {
    el.sbTarget.textContent = room.isSuperOver ? "SUPER OVER" : "1st Innings";
    el.scoreboard.classList.toggle("tension-amber", Boolean(room.isSuperOver));
  }

  el.sbThisOver.textContent = `OVER: ${room.thisOver && room.thisOver.length ? room.thisOver.join(" ") : "—"}`;

  if (room.lastOutcome && room.lastOutcome.seq && room.lastOutcome.seq > lastAnimatedBallSeq) {
    lastAnimatedBallSeq = room.lastOutcome.seq;
    showResultPill(room.lastOutcome.label, room.lastOutcome.isOut);
    playOutcomeAudioAndCanvas(room.lastOutcome);
  }

  if (room.status === "forfeited") {
    if (timerInterval) {
      clearInterval(timerInterval);
      timerInterval = null;
    }
    buildNumberPad(activePickPool(room.isSuperOver), true);
    const iForfeited = room.forfeitedBy === profile.uid;
    const hostName = room.host?.name || "Host";
    const guestName = room.guest?.name || "Guest";
    const winnerName = room.winnerUid === room.host?.uid ? hostName : guestName;
    const loserName = room.winnerUid === room.host?.uid ? guestName : hostName;

    if (!iForfeited) {
      sound.matchResult(true);
      commitMatchOutcome(room.matchId, winnerName, loserName);
    }

    showOverlay(
      iForfeited ? "MATCH FORFEITED" : "OPPONENT LEFT — YOU WIN!",
      iForfeited ? "You exited the match." : `${winnerName} wins by forfeit.`,
      [{ label: "Back to Lobby", className: "btn-primary", onClick: () => exitToLobby() }]
    );
    return;
  }

  if (room.status === "finished") {
    if (timerInterval) {
      clearInterval(timerInterval);
      timerInterval = null;
    }
    buildNumberPad(activePickPool(room.isSuperOver), true);
    const hostName = room.host?.name || "Host";
    const guestName = room.guest?.name || "Guest";
    const won = !room.isTie && room.winnerUid === profile.uid;

    sound.matchResult(won);
    if (!room.isTie) {
      const winnerName = room.winnerUid === room.host?.uid ? hostName : guestName;
      const loserName = room.winnerUid === room.host?.uid ? guestName : hostName;
      commitMatchOutcome(room.matchId, winnerName, loserName);
    }

    showOverlay(
      room.isTie ? "MATCH TIED!" : won ? "YOU WON!" : "MATCH LOST",
      `1st Innings: ${room.innings1Runs} · 2nd Innings: ${room.innings2Runs ?? room.runs}`,
      [{ label: "Back to Lobby", className: "btn-primary", onClick: () => exitToLobby() }]
    );
    return;
  }

  const pool = activePickPool(room.isSuperOver);
  const alreadyPicked = room.picks && room.picks[profile.uid] !== undefined;
  selectedPick = alreadyPicked ? room.picks[profile.uid] : null;
  el.pickStatus.textContent = alreadyPicked
    ? `Locked in ${selectedPick}. Waiting for opponent…`
    : isBatting
      ? `Pick your shot (${pool.join(", ")})`
      : `Pick your delivery (${pool.join(", ")})`;
  buildNumberPad(pool, alreadyPicked);

  if (room.pickDeadline) {
    startDeadlineTimer(room.pickDeadline, PICK_WINDOW_MS, () => {
      handleRoomPickTimeout(room);
    });
  }
}

function handlePickClick(num) {
  sound.click();
  if (matchMode === "ai") {
    if (!aiState || !aiState.awaitingPick) return;
    selectedPick = num;
    buildNumberPad(activePickPool(aiState.isSuperOver), true);
    if (timerInterval) {
      clearInterval(timerInterval);
      timerInterval = null;
    }
    resolveAiBall(num);
  } else if (matchMode === "room") {
    submitRoomPick(num);
  }
}

function exitToLobby() {
  clearTimers();
  hideOverlay();
  hideResultPill();
  if (unsubscribeRoom) {
    unsubscribeRoom();
    unsubscribeRoom = null;
  }
  activeRoomCode = null;
  lastAnimatedBallSeq = 0;
  aiState = null;
  currentRoomState = null;
  matchMode = null;
  roomPollLock = false;
  refreshLeaderboard();
  showScreen("lobby");
}

function init() {
  updateMuteIcons();
  renderLeaderboard();
  refreshLeaderboard();

  if (el.modeBadge) {
    el.modeBadge.textContent = "NETLIFY BLOBS + PER-TAB IDs";
  }

  if (profile.username) {
    el.usernameInput.value = profile.username;
  }

  el.usernameForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const cleaned = sanitizeUsername(el.usernameInput.value);
    if (!cleaned) {
      el.authError.textContent = "Please enter a player name.";
      return;
    }
    profile.username = cleaned;
    saveProfile(profile);
    el.authError.textContent = "";
    el.lobbyPlayerName.textContent = cleaned;
    showScreen("lobby");
    refreshLeaderboard().catch(() => {});

    const params = new URLSearchParams(window.location.search);
    const roomParam = params.get("room");
    if (roomParam && isValidRoomCode(roomParam)) {
      el.joinCodeInput.value = roomParam;
      await joinMultiplayerRoom(roomParam);
    }
  });

  el.btnSwitchPlayer.addEventListener("click", () => {
    sound.click();
    el.usernameInput.value = profile.username || "";
    showScreen("auth");
  });

  document.querySelectorAll(".chip[data-overs]").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".chip[data-overs]").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      selectedOvers = normalizeOvers(btn.dataset.overs);
      sound.click();
    });
  });

  document.querySelectorAll(".outs-chip[data-outs]").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".outs-chip[data-outs]").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      selectedOuts = normalizeOuts(btn.dataset.outs);
      sound.click();
    });
  });

  el.btnCreateRoom.addEventListener("click", async () => {
    sound.click();
    await createMultiplayerRoom();
  });

  el.btnPlayAi.addEventListener("click", () => {
    sound.click();
    startAiMatch();
  });

  el.joinForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    await joinMultiplayerRoom(el.joinCodeInput.value);
  });

  el.btnLeaveWaiting.addEventListener("click", async () => {
    if (activeRoomCode) {
      await roomClient.removeRoom(activeRoomCode);
    }
    exitToLobby();
  });

  el.btnCopyCode.addEventListener("click", async () => {
    if (!activeRoomCode) return;
    try {
      await navigator.clipboard.writeText(activeRoomCode);
      el.waitingStatus.textContent = "Code copied! Share it on WhatsApp.";
    } catch (_) {
      el.waitingStatus.textContent = `Code: ${activeRoomCode}`;
    }
  });

  el.btnShareLink.addEventListener("click", async () => {
    if (!activeRoomCode) return;
    const url = `${window.location.origin}${window.location.pathname}?room=${activeRoomCode}`;
    if (navigator.share) {
      try {
        await navigator.share({
          title: "CricMath",
          text: `Join my CricMath room: ${activeRoomCode}`,
          url
        });
        return;
      } catch (_) {}
    }
    try {
      await navigator.clipboard.writeText(url);
      el.waitingStatus.textContent = "Invite link copied! Paste into WhatsApp.";
    } catch (_) {
      el.waitingStatus.textContent = url;
    }
  });

  el.btnForfeit.addEventListener("click", async () => {
    await forfeitActiveRoom();
  });

  el.muteBtns.forEach((btn) => {
    if (!btn) return;
    btn.addEventListener("click", () => {
      sound.toggleMute();
      updateMuteIcons();
    });
  });
}

init();