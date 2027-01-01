// Synthesised rotor, wash and alert sounds. Starts on the first tap.
export class Sound {
  constructor() { this.on = true; }
  init(spec) {
    try {
      if (!this.c) { const c = this.c = new (window.AudioContext || window.webkitAudioContext)(); this.m = c.createGain(); this.m.gain.value = 0; this.m.connect(c.destination); const b = c.createBuffer(1, c.sampleRate * 2, c.sampleRate), d = b.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; const n = c.createBufferSource(); n.buffer = b; n.loop = true; this.nf = c.createBiquadFilter(); this.nf.type = 'bandpass'; this.nf.Q.value = .6; this.ng = c.createGain(); this.ng.gain.value = 0; n.connect(this.nf).connect(this.ng).connect(this.m); n.start(); this.lp = c.createBiquadFilter(); this.lp.type = 'lowpass'; this.lp.connect(this.m); this.o = [0, 1, 2, 3].map(i => { const o = c.createOscillator(); o.type = 'sawtooth'; const g = c.createGain(); g.gain.value = 0; o.connect(g).connect(this.lp); o.start(); return { o, g }; }); }
      this.c.resume?.(); this.spec = spec;
    } catch (e) { this.c = null; }
  }
  update(model, drone, speed, dist) {
    if (!this.c || !this.spec) return; const t = this.c.currentTime, s = this.spec, near = 1 / (1 + dist / (s.arm * 26 + 8)); this.m.gain.setTargetAtTime(this.on ? .5 : 0, t, .05); let a = 0;
    for (let i = 0; i < 4; i++) { const r = (model.rpm[i] + (s.coax ? model.rpm[i + 4] : model.rpm[i])) / 2; a += r / 4; this.o[i].o.frequency.setTargetAtTime(Math.max(20, r * s.hoverRpm / 60 * 2 * (1 + i * .006)), t, .03); this.o[i].g.gain.setTargetAtTime(Math.min(1, r) * .035 * near, t, .04); }
    this.lp.frequency.setTargetAtTime(s.hoverRpm / 60 * 2 * 5 + 300, t, .1); this.nf.frequency.setTargetAtTime(300 + 900 * s.pitch * (.6 + a * .6), t, .05); this.ng.gain.setTargetAtTime((a * .16 * near + Math.min(.1, speed * speed * .00025)), t, .06);
  }
  beep(f = 1800, d = .09, v = .12, n = 1, gap = .13) { if (!this.c || !this.on) return; for (let i = 0; i < n; i++) { const t = this.c.currentTime + i * gap, o = this.c.createOscillator(), g = this.c.createGain(); o.type = 'square'; o.frequency.value = f; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v * .35, t + .005); g.gain.setValueAtTime(v * .35, t + d); g.gain.linearRampToValueAtTime(0, t + d + .02); o.connect(g).connect(this.m); o.start(t); o.stop(t + d + .05); } }
  hit(v = 1, f = 500) { if (!this.c || !this.on) return; const t = this.c.currentTime, n = this.c.createBufferSource(), b = this.c.createBuffer(1, this.c.sampleRate * .4, this.c.sampleRate), d = b.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, 4); n.buffer = b; const q = this.c.createBiquadFilter(); q.type = 'lowpass'; q.frequency.value = f; const g = this.c.createGain(); g.gain.value = v; n.connect(q).connect(g).connect(this.m); n.start(t); }
}
