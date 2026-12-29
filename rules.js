export const ALLOWED_PICKS = [1, 2, 3, 4, 6, 10];
export const SUPER_OVER_PICKS = [4, 6, 10];
export const ALLOWED_OVERS = [2, 3, 5];
export const ALLOWED_OUTS = [2, 3, 5];
export const PICK_WINDOW_MS = 5000;
export const BALL_REVEAL_MS = 1400;
export const OVER_BALLS = 6;
export const SUPER_OVER_MAX_OUTS = 2;
export const WICKET_PENALTY_RUNS = 2;

export function sanitizeUsername(raw) {
  return String(raw || "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 15);
}

export function normalizeOvers(val) {
  const n = Number(val);
  return ALLOWED_OVERS.includes(n) ? n : 2;
}

export function normalizeOuts(val) {
  const n = Number(val);
  return ALLOWED_OUTS.includes(n) ? n : 2;
}

export function generateRoomCode() {
  let code = "";
  for (let i = 0; i < 6; i += 1) {
    code += String(Math.floor(Math.random() * 9) + 1);
  }
  return code;
}

export function isValidRoomCode(code) {
  return /^[1-9]{6}$/.test(String(code || "").trim());
}

export function isEvenFirstDigit(code) {
  if (!isValidRoomCode(code)) return true;
  return Number(String(code).trim()[0]) % 2 === 0;
}

export function resolveBattingOrderFromCode(code, hostUid, guestUid) {
  return isEvenFirstDigit(code) ? [hostUid, guestUid] : [guestUid, hostUid];
}

export function subtractRuns(currentRuns, amount, allowNegative = false) {
  const next = Number(currentRuns || 0) - Number(amount || 0);
  return allowNegative ? next : Math.max(0, next);
}

export function bigMinusSmallPair(pickA, pickB) {
  if (pickA === null || pickA === undefined || pickB === null || pickB === undefined) {
    return { big: null, small: null, diff: 0, text: "— - —" };
  }
  const a = Number(pickA);
  const b = Number(pickB);
  if (Number.isNaN(a) || Number.isNaN(b)) {
    return { big: null, small: null, diff: 0, text: "— - —" };
  }
  const big = Math.max(a, b);
  const small = Math.min(a, b);
  const diff = Math.max(0, big - small);
  return {
    big,
    small,
    diff,
    text: `${big} - ${small}`
  };
}

export function bigMinusSmall(pickA, pickB) {
  return bigMinusSmallPair(pickA, pickB).diff;
}

export function resolveBall(batterPick, bowlerPick, isSuperOver = false) {
  const validPool = isSuperOver ? SUPER_OVER_PICKS : ALLOWED_PICKS;
  const b = validPool.includes(batterPick) ? batterPick : null;
  const bw = validPool.includes(bowlerPick) ? bowlerPick : null;

  if (b !== null && bw !== null && b === bw) {
    return {
      isOut: true,
      runs: 0,
      penalty: WICKET_PENALTY_RUNS,
      label: `OUT! (-${WICKET_PENALTY_RUNS})`
    };
  }

  if (b === null) {
    return {
      isOut: false,
      runs: 0,
      penalty: 0,
      label: "DOT BALL (0)"
    };
  }

  if (b === 10) {
    return { isOut: false, runs: 10, penalty: 0, label: "MAX 10!" };
  }
  if (b === 6) {
    return { isOut: false, runs: 6, penalty: 0, label: "SIX! (6)" };
  }
  if (b === 4) {
    return { isOut: false, runs: 4, penalty: 0, label: "FOUR! (4)" };
  }

  return {
    isOut: false,
    runs: b,
    penalty: 0,
    label: b === 1 ? "1 RUN" : `${b} RUNS`
  };
}

export function formatOvers(balls) {
  const safe = Math.max(0, Number(balls || 0));
  const completedOvers = Math.floor(safe / OVER_BALLS);
  const remBalls = safe % OVER_BALLS;
  return `${completedOvers}.${remBalls}`;
}

export function determineWinner(innings1Runs, innings2Runs, firstBatterUid, secondBatterUid) {
  if (innings2Runs > innings1Runs) {
    return { isTie: false, winnerUid: secondBatterUid };
  }
  if (innings1Runs > innings2Runs) {
    return { isTie: false, winnerUid: firstBatterUid };
  }
  return { isTie: true, winnerUid: null };
}