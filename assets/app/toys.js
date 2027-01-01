// 墙上三张能动手的画。每张都是一块画布，只有在动的时候才重画。坐标 1024×576。
const W = 1024, H = 576, INK = '#2b2420';
const pic = src => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = src; });
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
// 弹簧：从当前速度接着动，停了就不再算
export class Spring {
  constructor(x, k = 120, c = 14) { this.x = this.to = x; this.v = 0; this.k = k; this.c = c; }
  tick(dt) { for (let s = Math.min(dt, .05); s > 0; s -= .008) { const h = Math.min(s, .008); this.v += ((this.to - this.x) * this.k - this.v * this.c) * h; this.x += this.v * h; }
    if (Math.abs(this.v) < .002 * this.unit && Math.abs(this.to - this.x) < .002 * this.unit) { this.x = this.to; this.v = 0; return false; } return true; }
  unit = 1;
}
class Toy {
  constructor(mobile) { this.canvas = document.createElement('canvas'); this.s = mobile ? .75 : 1; this.canvas.width = W * this.s; this.canvas.height = H * this.s; this.g = this.canvas.getContext('2d'); this.used = false; this.held = false; this.hint = 0; this.dirty = true; this.on = 0; }
  down(x, y) { this.held = this.used = true; this.px = x * W; this.py = y * H; this.grab(this.px, this.py); this.dirty = true; }
  move(x, y) { if (!this.held) return; this.px = clamp(x, -.15, 1.15) * W; this.py = clamp(y, -.3, 1.2) * H; this.drag(this.px, this.py); this.dirty = true; }
  up() { if (!this.held) return; this.held = false; this.drop(); this.dirty = true; }
  grab() {} drag() {} drop() {}
  // 没人碰过的时候，一个小圆点每隔几秒示范一次
  tick(dt) {
    this.on += dt; let show = false;
    if (!this.used && this.on > 1.2) { this.hint += dt; if (this.hint > 3.6) this.hint = 0; show = this.hint < 1.7; }
    const busy = this.step(dt) || this.held || show || this.hinted !== show || this.dirty;
    this.hinted = show; this.dirty = false; if (!busy) return false;
    const g = this.g; g.setTransform(this.s, 0, 0, this.s, 0, 0); this.paint(g);
    if (show) { const u = this.hint / 1.7, e = u * u * (3 - 2 * u), [x0, y0, x1, y1] = this.path, a = Math.min(1, u * 6, (1 - u) * 6);
      g.globalAlpha = a; g.fillStyle = '#fff'; g.strokeStyle = INK; g.lineWidth = 7; g.beginPath(); g.arc(x0 + (x1 - x0) * e, y0 + (y1 - y0) * e, 26, 0, 7); g.fill(); g.stroke(); g.globalAlpha = 1; }
    return true;
  }
}
// ── Until They Forget：把海报从镇子后面拉起来 ──
class Posters extends Toy {
  constructor(m, src) { super(m); this.path = [W * .5, H * .56, W * .5, H * .2]; this.i = 0; this.p = new Spring(.42, 90, 13); this.ready = Promise.all(src.map(pic)).then(a => { this.a = a; this.dirty = true; }); }
  grab(x, y) { this.y0 = y; this.p0 = this.p.x; this.moved = 0; }
  drag(x, y) { this.moved = Math.max(this.moved, Math.abs(y - this.y0)); this.p.to = clamp(this.p0 + (this.y0 - y) / (H * .55), 0, 1.06); if (this.p.x < .06 && !this.swapped) { this.i = (this.i + 1) % this.a.length; this.swapped = true; } if (this.p.x > .3) this.swapped = false; }
  drop() { if (this.moved < 8) { if (this.p0 > .8) { this.next = true; this.p.to = 0; } else this.p.to = 1; } else this.p.to = this.p.x > .55 ? 1 : .42; }
  step(dt) { const b = this.p.tick(dt); if (this.next && this.p.x < .05) { this.i = (this.i + 1) % this.a.length; this.next = false; this.p.to = 1; } return b; }
  paint(g) {
    const im = this.a[this.i], cut = .655, top = H * cut, sy = im.height * cut;
    g.fillStyle = '#d8c7a6'; g.fillRect(0, 0, W, H); g.fillStyle = '#cdba96';
    for (let k = 0; k < 9; k++) { const a = Math.PI + (k + .1) * Math.PI / 9; g.beginPath(); g.moveTo(W / 2, top); g.lineTo(W / 2 + Math.cos(a) * 900, top + Math.sin(a) * 900); g.lineTo(W / 2 + Math.cos(a + .17) * 900, top + Math.sin(a + .17) * 900); g.fill(); }
    const y = (1 - this.p.x) * top; g.save(); g.beginPath(); g.rect(0, 0, W, top); g.clip();
    g.fillStyle = INK; g.fillRect(W * .18, y + top * .2, 14, top); g.fillRect(W * .8, y + top * .2, 14, top);   // 撑海报的两根杆
    g.fillStyle = 'rgba(43,36,32,.28)'; g.fillRect(16, y + 12, W, top); g.drawImage(im, 0, 0, im.width, sy, 0, y, W, top); g.restore();
    g.drawImage(im, 0, sy, im.width, im.height - sy, 0, top, W, H - top);
  }
}
// ── Well Down!：抓着酱瓶往他身上挤 ──
class Sauce extends Toy {
  constructor(m, src) { super(m); this.path = [W * .42, H * .22, W * .72, H * .22]; this.x = new Spring(W * .5, 160, 20); this.x.unit = 200; this.sq = new Spring(0, 260, 16); this.hop = new Spring(0, 170, 9); this.hop.unit = 100; this.pts = []; this.t = 0; this.ready = Promise.all(src.map(pic)).then(a => { this.a = a; this.dirty = true; }); }
  grab(x) { this.x.to = clamp(x, 120, W - 90); this.sq.to = 1; this.hop.v -= 90; }
  drag(x) { this.x.to = clamp(x, 120, W - 90); }
  drop() { this.sq.to = 0; this.pts.push(null); if (this.cover() > .75) { this.hop.v -= 900; this.done = 1.1; } }
  cover() { const s = new Set(); for (const p of this.pts) if (p && p.on) s.add(Math.floor((p.x - 470) / 34)); return s.size / 9; }
  step(dt) {
    let b = this.x.tick(dt); b = this.sq.tick(dt) || b; b = this.hop.tick(dt) || b;
    if (this.held && this.sq.x > .5) { const x0 = this.lx ?? this.x.x, m = Math.max(1, Math.ceil(dt / .01));
      for (let i = 1; i <= m; i++) { this.t += dt / m; const x = x0 + (this.x.x - x0) * i / m, on = x > 440 && x < 800, y = on ? 408 + Math.sin(this.t * 17) * 36 : x > 150 && x < 890 ? 440 : 520;
        const l = this.pts[this.pts.length - 1]; if (l && l.on !== on) this.pts.push(null);
        this.pts.push({ x: x + Math.cos(this.t * 17) * 9, y, on }); } this.pts = this.pts.slice(-900); this.lx = this.x.x; b = true; } else this.lx = undefined;
    if (this.done > 0) { this.done -= dt; b = true; if (this.done <= 0) this.pts = this.pts.filter(p => p && p.on).slice(-420); }
    return b;
  }
  paint(g) {
    const [saus, bottle] = this.a, floor = H * .7;
    g.fillStyle = '#28c2a0'; g.fillRect(0, 0, W, H);
    for (let r = 0; r < 5; r++) { const y0 = floor + (H - floor) * (r / 5) ** 1.5, y1 = floor + (H - floor) * ((r + 1) / 5) ** 1.5; for (let c = -9; c < 9; c++) { const f = y => .55 + (y - floor) / (H - floor) * .8; g.fillStyle = (r + c) & 1 ? '#eafaf3' : '#12a585'; g.beginPath(); g.moveTo(W / 2 + c * 150 * f(y0), y0); g.lineTo(W / 2 + (c + 1) * 150 * f(y0), y0); g.lineTo(W / 2 + (c + 1) * 150 * f(y1), y1); g.lineTo(W / 2 + c * 150 * f(y1), y1); g.fill(); } }
    const w = 800, h = w * saus.height / saus.width, sx = 130, sy = 298 + Math.min(0, this.hop.x), lie = 1 + clamp(this.hop.x, 0, 40) * .002;
    g.fillStyle = 'rgba(12,90,72,.45)'; g.beginPath(); g.ellipse(W / 2 + 10, 298 + h - 14, 390, 24, 0, 0, 7); g.fill();
    const line = on => { for (const [c, lw, o] of [['#a90a10', 34, 5], ['#e61a17', 28, 0], ['#ff7a66', 5, -7]]) { g.strokeStyle = c; g.lineWidth = lw; g.lineCap = g.lineJoin = 'round'; g.beginPath(); let pen = false; for (const p of this.pts) { if (!p || p.on !== on) { pen = false; continue; } const y = p.y + o + (on ? Math.min(0, this.hop.x) : 0); pen ? g.lineTo(p.x, y) : (g.moveTo(p.x, y), g.lineTo(p.x + .1, y)); pen = true; } g.stroke(); } };
    line(false); g.save(); g.translate(0, sy + h); g.scale(1, 1 / lie); g.drawImage(saus, sx, -h, w, h); g.restore(); line(true);
    const x = this.x.x, q = this.sq.x, bw = 190 * (1 - q * .12), bh = 190 * bottle.height / bottle.width * .86 * (1 + q * .05), by = -34 + q * 10, l = this.pts[this.pts.length - 1];
    if (this.held && q > .5 && l) { g.strokeStyle = '#e61a17'; g.lineWidth = 17; g.lineCap = 'round'; g.beginPath(); g.moveTo(x, by + bh - 6); g.quadraticCurveTo(x, (by + bh + l.y) / 2, l.x, l.y); g.stroke(); }
    g.save(); g.translate(x, by); g.rotate(clamp(-this.x.v * .00016, -.2, .2)); g.drawImage(bottle, -bw / 2, 0, bw, bh); g.restore();
  }
}
// ── Just Add Water：把头从水杯里拽出来，按到自己脖子上 ──
class Heads extends Toy {
  constructor(m, src) { super(m); this.path = [W * .74, H * .62, W * .36, H * .3]; this.n = 0; this.x = new Spring(W * .74, 150, 13); this.y = new Spring(H * .74, 150, 13); this.x.unit = this.y.unit = 200; this.wat = new Spring(0, 60, 3.2); this.wat.unit = 60; this.fall = null; this.bump = new Spring(0, 220, 11); this.bump.unit = 80; this.ready = Promise.all(src.map(pic)).then(a => { this.a = a; this.dirty = true; }); }
  neck() { return [W * .36, H * .655 - this.n * 92 - 52]; }
  grab(x, y) { this.ok = Math.hypot(x - this.x.x, y - this.y.x) < 170 && !this.fall; if (this.ok) { this.wat.v += 60; this.x.k = this.y.k = 420; this.x.c = this.y.c = 36; } else this.bump.v += 120; }
  drag(x, y) { if (this.ok) { const was = this.y.to < H * .5; this.x.to = x; this.y.to = y; if (!was && y < H * .5) this.wat.v -= 190; } }
  drop() {
    if (!this.ok) return; this.x.k = this.y.k = 150; this.x.c = this.y.c = 13; const [nx, ny] = this.neck();
    if (Math.hypot(this.x.x - nx, this.y.x - ny) < 190) { this.x.to = nx; this.y.to = ny; this.land = .32; } else { this.x.to = W * .74; this.y.to = H * .74; this.plop = .3; }
  }
  step(dt) {
    let b = this.x.tick(dt); b = this.y.tick(dt) || b; b = this.wat.tick(dt) || b; b = this.bump.tick(dt) || b;
    if (this.plop > 0) { b = true; this.plop -= dt; if (this.plop <= 0) this.wat.v += 220; }
    if (this.land > 0) { b = true; this.land -= dt; if (this.land <= 0) { this.n++; this.bump.v += 260; this.x.x = this.x.to = W * .74; this.x.v = 0; this.y.x = H * 1.1; this.y.to = H * .74; this.y.v = 0; this.wat.v += 120; if (this.n === 4) this.wait = .7; } }
    if (this.wait > 0) { b = true; this.wait -= dt; if (this.wait <= 0) { this.fall = Array.from({ length: this.n }, (_, i) => ({ x: W * .36, y: this.hy(i), vx: (i % 2 ? 1 : -1) * (90 + i * 60), vy: -260 - i * 40, r: 0, vr: (i % 2 ? 1 : -1) * (2 + i) })); this.n = 0; } }
    if (this.fall) { b = true; for (const h of this.fall) { h.vy += 1500 * dt; h.x += h.vx * dt; h.y += h.vy * dt; h.r += h.vr * dt; } if (this.fall.every(h => h.y > H + 140)) this.fall = null; }
    return b;
  }
  hy(i) { return H * .655 - i * 92 - 52 + this.bump.x * .1 * (i + 1) * .5; }
  paint(g) {
    const [cup, head, body] = this.a, hw = 104, hh = hw * head.height / head.width;
    g.fillStyle = '#e4705c'; g.fillRect(0, 0, W, H); g.strokeStyle = '#c9553f'; g.lineWidth = 5; g.beginPath();
    for (let r = 0; r < 6; r++) { const y = r * 84; g.moveTo(0, y); g.lineTo(W, y); for (let c = 0; c < 9; c++) { const x = c * 146 + (r & 1) * 73; g.moveTo(x, y); g.lineTo(x, y + 84); } } g.stroke();
    g.fillStyle = '#7d1f22'; g.fillRect(0, 84, W, 26);
    const bw = 330, bh = bw * body.height / body.width; g.drawImage(body, W * .36 - bw / 2, H * .6 + this.bump.x * .1, bw, bh);
    g.fillStyle = '#f4b6a4'; g.fillRect(0, H - 54, W, 54); g.fillStyle = '#d98a78'; g.fillRect(0, H - 54, W, 8);
    const one = (x, y, r = 0) => { g.save(); g.translate(x, y); g.rotate(r); g.drawImage(head, -hw / 2, -hh / 2, hw, hh); g.restore(); };
    for (let i = 0; i < this.n; i++) one(W * .36 + Math.sin(i * 2.1) * 5, this.hy(i));
    if (this.fall) for (const h of this.fall) one(h.x, h.y, h.r);
    const cw = 250, ch = cw * cup.height / cup.width, cx = W * .74 - cw / 2, cy = H - 34 - ch, wl = cy + 66 + this.wat.x * .22;
    const hx = this.x.x, y = this.y.x, inside = Math.abs(hx - W * .74) < 80 && y > cy + 20;
    const water = () => { g.beginPath(); g.moveTo(cx + 14, wl); const k = this.wat.x * .35; g.quadraticCurveTo(cx + cw * .3, wl - k, cx + cw / 2, wl); g.quadraticCurveTo(cx + cw * .7, wl + k, cx + cw - 14, wl); g.lineTo(cx + cw - 18, cy + ch - 26); g.quadraticCurveTo(cx + cw / 2, cy + ch - 14, cx + 18, cy + ch - 26); g.closePath(); };
    g.fillStyle = 'rgba(120,214,222,.62)'; water(); g.fill();
    if (inside) one(hx, y);
    g.save(); water(); g.clip(); g.fillStyle = 'rgba(120,214,222,.42)'; g.fillRect(0, 0, W, H); g.restore(); g.strokeStyle = '#effdfd'; g.lineWidth = 5; g.beginPath(); g.moveTo(cx + 14, wl); { const k = this.wat.x * .35; g.quadraticCurveTo(cx + cw * .3, wl - k, cx + cw / 2, wl); g.quadraticCurveTo(cx + cw * .7, wl + k, cx + cw - 14, wl); } g.stroke();
    g.drawImage(cup, cx, cy, cw, ch);
    if (!inside) { if (this.held && this.ok) { g.fillStyle = 'rgba(150,226,232,.95)'; for (let i = 0; i < 3; i++) { const f = (performance.now() / 420 + i / 3) % 1; g.beginPath(); g.ellipse(hx - 26 + i * 26, y + hh / 2 + f * 90, 5, 9, 0, 0, 7); g.fill(); } } one(hx, y, clamp(this.x.v * .0003, -.35, .35)); }
  }
}
export const makeToys = (a, mobile) => ({ utf: new Posters(mobile, a.utf), wd: new Sauce(mobile, a.wd), jaw: new Heads(mobile, a.jaw) });
