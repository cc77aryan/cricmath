export class StadiumRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas ? canvas.getContext("2d") : null;
    this.rafId = null;
    this.anim = {
      mode: "idle",
      runs: 0,
      isOut: false,
      startedAt: 0,
      duration: 800
    };
  }

  setIdle() {
    this.anim.mode = "idle";
    this.anim.runs = 0;
    this.anim.isOut = false;
  }

  triggerBowling(duration = 700) {
    this.anim = {
      mode: "bowling",
      runs: 0,
      isOut: false,
      startedAt: performance.now(),
      duration
    };
  }

  triggerOutcome(outcome, duration = 1100) {
    this.anim = {
      mode: outcome.isOut ? "wicket" : "hit",
      runs: outcome.runs || 0,
      isOut: Boolean(outcome.isOut),
      startedAt: performance.now(),
      duration
    };
  }

  startLoop() {
    if (this.rafId || !this.ctx) return;
    const step = (now) => {
      this.resizeIfNeeded();
      this.draw(now);
      this.rafId = requestAnimationFrame(step);
    };
    this.rafId = requestAnimationFrame(step);
  }

  stopLoop() {
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  resizeIfNeeded() {
    if (!this.canvas) return;
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(240, Math.round(rect.width * dpr));
    const h = Math.max(240, Math.round(rect.height * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
  }

  draw(now) {
    const ctx = this.ctx;
    const w = this.canvas.width;
    const h = this.canvas.height;
    ctx.clearRect(0, 0, w, h);

    const skyGrad = ctx.createLinearGradient(0, 0, 0, h * 0.52);
    skyGrad.addColorStop(0, "#050b18");
    skyGrad.addColorStop(1, "#0f2342");
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, w, h * 0.52);

    this.drawTower(ctx, w * 0.18, h * 0.22, w * 0.12);
    this.drawTower(ctx, w * 0.82, h * 0.22, w * 0.12);

    const turfGrad = ctx.createLinearGradient(0, h * 0.44, 0, h);
    turfGrad.addColorStop(0, "#14532d");
    turfGrad.addColorStop(1, "#052e16");
    ctx.fillStyle = turfGrad;
    ctx.beginPath();
    ctx.ellipse(w * 0.5, h * 0.78, w * 0.68, h * 0.44, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = "rgba(255, 255, 255, 0.22)";
    ctx.lineWidth = Math.max(1.5, w * 0.004);
    ctx.beginPath();
    ctx.ellipse(w * 0.5, h * 0.78, w * 0.58, h * 0.36, 0, 0, Math.PI * 2);
    ctx.stroke();

    const pitchTopW = w * 0.11;
    const pitchBotW = w * 0.22;
    const pitchTopY = h * 0.5;
    const pitchBotY = h * 0.9;
    ctx.fillStyle = "#c29b61";
    ctx.beginPath();
    ctx.moveTo(w * 0.5 - pitchTopW * 0.5, pitchTopY);
    ctx.lineTo(w * 0.5 + pitchTopW * 0.5, pitchTopY);
    ctx.lineTo(w * 0.5 + pitchBotW * 0.5, pitchBotY);
    ctx.lineTo(w * 0.5 - pitchBotW * 0.5, pitchBotY);
    ctx.closePath();
    ctx.fill();

    const elapsed = Math.max(0, now - this.anim.startedAt);
    const t = Math.min(1, elapsed / Math.max(1, this.anim.duration));
    const active = this.anim.mode !== "idle" && elapsed < this.anim.duration;

    const wicketScatter = active && this.anim.mode === "wicket" ? Math.sin(t * Math.PI) * 14 : 0;
    this.drawStumps(ctx, w * 0.5, h * 0.84, h * 0.075, wicketScatter);

    const batSwing = active && this.anim.mode === "hit" ? -Math.sin(t * Math.PI) * 0.95 : 0.25;
    this.drawBatter(ctx, w * 0.56, h * 0.81, h * 0.09, batSwing);

    this.drawBowler(ctx, w * 0.5, h * 0.53, h * 0.065);

    if (active) {
      this.drawBall(ctx, w, h, t);
    }
  }

  drawTower(ctx, x, y, size) {
    ctx.fillStyle = "#1e293b";
    ctx.fillRect(x - size * 0.12, y, size * 0.24, size * 1.4);
    const glow = ctx.createRadialGradient(x, y, size * 0.05, x, y, size * 1.3);
    glow.addColorStop(0, "rgba(248, 250, 252, 0.55)");
    glow.addColorStop(0.4, "rgba(125, 211, 252, 0.16)");
    glow.addColorStop(1, "rgba(125, 211, 252, 0)");
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(x, y, size * 1.3, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#f8fafc";
    ctx.fillRect(x - size * 0.45, y - size * 0.18, size * 0.9, size * 0.26);
  }

  drawStumps(ctx, cx, baseY, height, scatter) {
    const offsets = [-height * 0.14, 0, height * 0.14];
    ctx.strokeStyle = "#f8fafc";
    ctx.lineWidth = Math.max(2, height * 0.055);
    offsets.forEach((dx, idx) => {
      const tilt = idx === 0 ? -scatter * 0.02 : idx === 2 ? scatter * 0.02 : scatter * 0.01;
      const shiftX = idx === 0 ? -scatter : idx === 2 ? scatter : scatter * 0.4;
      ctx.save();
      ctx.translate(cx + dx + shiftX, baseY);
      ctx.rotate(tilt);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(0, -height);
      ctx.stroke();
      ctx.restore();
    });

    if (scatter < 2) {
      ctx.strokeStyle = "#fbbf24";
      ctx.lineWidth = Math.max(1.5, height * 0.035);
      ctx.beginPath();
      ctx.moveTo(cx - height * 0.15, baseY - height);
      ctx.lineTo(cx + height * 0.15, baseY - height);
      ctx.stroke();
    }
  }

  drawBatter(ctx, x, y, h, batAngle) {
    ctx.strokeStyle = "#e2e8f0";
    ctx.lineWidth = Math.max(2, h * 0.05);
    ctx.beginPath();
    ctx.moveTo(x, y - h * 0.45);
    ctx.lineTo(x - h * 0.16, y);
    ctx.moveTo(x, y - h * 0.45);
    ctx.lineTo(x + h * 0.14, y);
    ctx.moveTo(x, y - h * 0.78);
    ctx.lineTo(x, y - h * 0.42);
    ctx.stroke();

    ctx.fillStyle = "#38bdf8";
    ctx.beginPath();
    ctx.arc(x, y - h * 0.9, h * 0.11, 0, Math.PI * 2);
    ctx.fill();

    ctx.save();
    ctx.translate(x - h * 0.06, y - h * 0.55);
    ctx.rotate(batAngle);
    ctx.fillStyle = "#d97706";
    ctx.fillRect(-h * 0.04, -h * 0.42, h * 0.08, h * 0.42);
    ctx.restore();
  }

  drawBowler(ctx, x, y, h) {
    ctx.strokeStyle = "#cbd5e1";
    ctx.lineWidth = Math.max(1.8, h * 0.055);
    ctx.beginPath();
    ctx.moveTo(x, y - h * 0.4);
    ctx.lineTo(x - h * 0.12, y);
    ctx.moveTo(x, y - h * 0.4);
    ctx.lineTo(x + h * 0.12, y);
    ctx.moveTo(x, y - h * 0.75);
    ctx.lineTo(x, y - h * 0.38);
    ctx.stroke();

    ctx.fillStyle = "#f59e0b";
    ctx.beginPath();
    ctx.arc(x, y - h * 0.86, h * 0.12, 0, Math.PI * 2);
    ctx.fill();
  }

  drawBall(ctx, w, h, t) {
    let bx = w * 0.5;
    let by = h * 0.55 + t * (h * 0.28);
    let r = Math.max(3, w * (0.008 + t * 0.007));

    if (this.anim.mode === "hit") {
      const powerScale = this.anim.runs >= 6 ? 1.15 : 0.75;
      bx = w * 0.5 + Math.sin(t * Math.PI) * w * 0.38 * powerScale;
      by = h * 0.82 - Math.sin(t * Math.PI) * h * 0.55 * powerScale;
      r = Math.max(4, w * 0.014);
    } else if (this.anim.mode === "wicket") {
      bx = w * 0.5 + Math.sin(t * Math.PI * 2) * w * 0.06;
      by = h * 0.82 - Math.sin(t * Math.PI) * h * 0.12;
      r = Math.max(4, w * 0.013);
    }

    ctx.fillStyle = "#ef4444";
    ctx.beginPath();
    ctx.arc(bx, by, r, 0, Math.PI * 2);
    ctx.fill();
  }
}