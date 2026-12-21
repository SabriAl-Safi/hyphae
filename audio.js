/* Hyphae procedural music: Web Audio synthesis, no assets.
   window.HyphaeAudio.create(opts) -> engine
   engine.start()            call from a user gesture
   engine.setState({season:'winter'|'spring'|'summer'|'autumn', colony:0..1, pressure:0..1})
   engine.set(params)        tweak any key of engine.params
   engine.stinger(name)      'rain' | 'drought' | 'treeDeath' | 'fruit'
   engine.setMuted(bool), engine.stop(), engine.reseed(n)            */
(function (root) {
  'use strict';

  var NOTE = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  function midiHz(m) { return 440 * Math.pow(2, (m - 69) / 12); }

  /* per-season musical character. root is a MIDI note. */
  /* tone: drone softness 0..1 (low = mostly a soft root, dark filter; 0.8 = fifth and octave audible) */
  /* box: melody sounds like a music box (bell-like, longer ring); melOct: melody octave (default 1); glass: average seconds between glassy pad notes (0 = none) */
  /* wind: gusting wind and rustling leaves level 0..1 */
  /* stream: babbling-brook noise level 0..1; ripple: average seconds between quick running notes (0 = none) */
  /* melody: level 0..1, beat = seconds per beat, contour = +1 rising / -1 falling / 0 wandering, rest = seconds between phrases */
  var SEASONS = {
    winter: { root: 48, scale: [0, 2, 7, 9],           density: 0.12, bright: 0.60, oct: [1, 2], drone: 0.8, tone: 0.8, birds: 0.0,  melody: 0.5, beat: 1.1,  contour: 0, rest: 14, melOct: 2, box: true, glass: 13 },
    spring: { root: 55, scale: [0, 2, 4, 7, 9, 11],    density: 0.45, bright: 0.95, oct: [1, 2], drone: 0.4, tone: 0.3, birds: 0.6,  melody: 0.7, beat: 0.55, contour: 1, rest: 6 },
    summer: { root: 57, scale: [0, 2, 4, 7, 9],        density: 0.50, bright: 1.00, oct: [1, 2], drone: 0.5, tone: 0.5, birds: 0.8,  melody: 0.75, beat: 0.34, contour: 0, rest: 3.5, stream: 1.0, ripple: 6 },
    autumn: { root: 50, scale: [0, 2, 4, 7, 9, 10],    density: 0.30, bright: 0.55, oct: [1, 2], drone: 0.8, tone: 0.6, birds: 0.12, melody: 0.6, beat: 0.8,  contour: -1, rest: 8, wind: 1.0 }
  };

  var GUSTS = [[0.13, 0.3], [0.21, 0.2]];  // [frequency Hz, depth] of the slow gust rhythms

  var DEFAULTS = {
    master: 0.5,      // overall volume 0..1
    reverb: 0.45,     // wet amount 0..1
    density: 1.0,     // multiplier on note rate
    brightness: 1.0,  // multiplier on filter cutoff
    drone: 0,         // drone volume (0 = no low drone at all)
    soil: 0.3,        // noise bed volume
    notes: 0.5,       // plucked-note volume
    pad: 0.5,         // colony pad volume
    stingers: 0.7,    // stinger volume
    melody: 0.6,      // melody volume
    birds: 0.5,       // birdsong chirps
    stream: 0.5,      // babbling brook volume
    wind: 0.5,        // wind and leaf-rustle volume
    glide: 5          // seconds to glide between seasons
  };

  function mulberry32(a) {
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      var t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }

  function create(opts) {
    opts = opts || {};
    var E = {
      params: Object.assign({}, DEFAULTS, opts.params || {}),
      seasons: JSON.parse(JSON.stringify(SEASONS)),
      state: { season: 'winter', colony: 0.1, pressure: 0 },
      running: false, muted: false
    };
    var rng = mulberry32(opts.seed || 1);
    var ctx, out, dry, wet, conv, drone, soilG, noteBus, padBus, stingBus, filt, timer, nextNote = 0, nextPad = 0, nextBird = 0, nextRipple = 0, nextBubble = 0, nextRustle = 0, nextGlass = 0, windG, windBuf, streamG, melBus, mel = { phrase: null, idx: 0, next: 0 }, padVoices = [];

    function ensure() {
      if (ctx) return;
      var AC = root.AudioContext || root.webkitAudioContext;
      ctx = new AC();
      out = ctx.createGain(); out.connect(ctx.destination);
      dry = ctx.createGain(); wet = ctx.createGain();
      conv = ctx.createConvolver(); conv.buffer = impulse(2.8, 2.6);
      dry.connect(out); wet.connect(conv); conv.connect(out);
      noteBus = bus(); padBus = bus(); stingBus = bus(); melBus = bus();
      buildDrone(); buildSoil(); buildStream(); buildWind();
      applyParams();
    }
    function bus() { var g = ctx.createGain(); g.connect(dry); g.connect(wet); return g; }
    function impulse(sec, decay) {
      var n = Math.floor(ctx.sampleRate * sec), b = ctx.createBuffer(2, n, ctx.sampleRate);
      for (var c = 0; c < 2; c++) {
        var d = b.getChannelData(c);
        for (var i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, decay);
      }
      return b;
    }
    function noiseBuf(sec) {
      var n = Math.floor(ctx.sampleRate * sec), b = ctx.createBuffer(1, n, ctx.sampleRate), d = b.getChannelData(0), last = 0;
      for (var i = 0; i < n; i++) { last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02; d[i] = last * 3.5; } // brown-ish
      return b;
    }

    /* drone: soft sines on root, fifth and octave, gently breathing */
    function buildDrone() {
      filt = ctx.createBiquadFilter(); filt.type = 'lowpass'; filt.Q.value = 0.3;
      drone = { g: ctx.createGain(), oscs: [], pg: [], mult: [1, 1.5, 2] };
      for (var i = 0; i < 3; i++) { var o = ctx.createOscillator(); o.type = 'sine'; var og = ctx.createGain(); og.gain.value = [1, 0.5, 0.35][i]; o.connect(og); og.connect(filt); o.start(); drone.oscs.push(o); drone.pg.push(og); }
      filt.connect(drone.g); drone.g.connect(dry); drone.g.connect(wet);
      var lfo = ctx.createOscillator(), lg = ctx.createGain();
      lfo.frequency.value = 0.07; lg.gain.value = 0.25; lfo.connect(lg); lg.connect(drone.g.gain); lfo.start(); drone.lfoG = lg;
    }
    function buildSoil() {
      var src = ctx.createBufferSource(); src.buffer = noiseBuf(8); src.loop = true;
      var bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 700; bp.Q.value = 0.6;
      var lfo = ctx.createOscillator(), lg = ctx.createGain(); lfo.frequency.value = 0.09; lg.gain.value = 250; lfo.connect(lg); lg.connect(bp.frequency); lfo.start();
      soilG = ctx.createGain(); src.connect(bp); bp.connect(soilG); soilG.connect(dry); soilG.connect(wet); src.start();
    }

    /* brook: bright noise through a bandpass whose centre and level jitter quickly, like water over stones */
    function buildStream() {
      var n = Math.floor(ctx.sampleRate * 6), b = ctx.createBuffer(1, n, ctx.sampleRate), d = b.getChannelData(0);
      for (var i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
      var src = ctx.createBufferSource(); src.buffer = b; src.loop = true;
      var bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1400; bp.Q.value = 0.4;
      var hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 400;
      var g = ctx.createGain(); g.gain.value = 0.6;
      var o = ctx.createOscillator(), og = ctx.createGain(); o.frequency.value = 0.13; og.gain.value = 150; o.connect(og); og.connect(bp.frequency); o.start(); // slow drift only
      streamG = ctx.createGain(); streamG.gain.value = 0;
      src.connect(bp); bp.connect(hp); hp.connect(g); g.connect(streamG); streamG.connect(dry); streamG.connect(wet); src.start();
    }

    /* wind in the trees: broad noise whose level and pitch rise and fall in slow, uneven gusts */
    function buildWind() {
      var n = Math.floor(ctx.sampleRate * 6), d;
      windBuf = ctx.createBuffer(1, n, ctx.sampleRate); d = windBuf.getChannelData(0);
      for (var i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
      var src = ctx.createBufferSource(); src.buffer = windBuf; src.loop = true;
      var bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 650; bp.Q.value = 0.6;
      var g = ctx.createGain(); g.gain.value = 0.5;
      GUSTS.forEach(function (gu) {
        var o = ctx.createOscillator(), og = ctx.createGain(), fg = ctx.createGain();
        o.frequency.value = gu[0]; og.gain.value = gu[1]; fg.gain.value = gu[1] * 700;
        o.connect(og); og.connect(g.gain); o.connect(fg); fg.connect(bp.frequency); o.start();
      });
      windG = ctx.createGain(); windG.gain.value = 0;
      src.connect(bp); bp.connect(g); g.connect(windG); windG.connect(dry); windG.connect(wet); src.start();
    }
    /* how strong the gust is right now, 0..1 (same slow rhythms as the wind's LFOs) */
    function gustNow() {
      var t = ctx.currentTime, v = 0.5;
      GUSTS.forEach(function (gu) { v += gu[1] * Math.sin(2 * Math.PI * gu[0] * t); });
      return Math.max(0, Math.min(1, v));
    }

    function sc() { return E.seasons[E.state.season] || E.seasons.winter; }

    function applyParams(fast) {
      if (!ctx) return;
      var p = E.params, s = sc(), t = ctx.currentTime, tc = fast ? 0.05 : p.glide / 3, c = E.state.colony, pr = E.state.pressure;
      out.gain.setTargetAtTime(E.muted ? 0 : p.master * 0.6, t, 0.1);
      wet.gain.setTargetAtTime(p.reverb * 0.9, t, 0.2);
      dry.gain.setTargetAtTime(1 - p.reverb * 0.4, t, 0.2);
      var tone = s.tone == null ? 0.8 : s.tone, f = (200 + 1600 * tone) * (1 + pr * 0.15), up = Math.min(1, tone / 0.8);
      filt.frequency.setTargetAtTime(f, t, tc);
      drone.pg[1].gain.setTargetAtTime(0.5 * up, t, tc);
      drone.pg[2].gain.setTargetAtTime(0.35 * up, t, tc);
      var hz = midiHz(s.root - 12);
      for (var di = 0; di < 3; di++) drone.oscs[di].frequency.setTargetAtTime(hz * drone.mult[di], t, tc);
      drone.lfoG.gain.setTargetAtTime(p.drone > 0 ? 0.25 : 0, t, tc);   // the breathing LFO must go too, or it would still sound
      drone.g.gain.setTargetAtTime(p.drone * 0.2 * s.drone * (0.7 + 0.5 * c), t, tc);
      soilG.gain.setTargetAtTime(p.soil * 0.12 * (0.7 + 0.4 * pr), t, tc);
      streamG.gain.setTargetAtTime(p.stream * 0.025 * (s.stream || 0), t, tc);
      windG.gain.setTargetAtTime(p.wind * 0.1 * (s.wind || 0), t, tc);
      noteBus.gain.value = p.notes;
      padBus.gain.value = p.pad;
      stingBus.gain.value = p.stingers;
      melBus.gain.value = p.melody;
    }

    /* a plucked note: triangle + soft sine octave, exponential decay */
    function pluck(midi, when, vel, dur) {
      var o = ctx.createOscillator(), o2 = ctx.createOscillator(), g = ctx.createGain(), lp = ctx.createBiquadFilter();
      o.type = 'sine'; o2.type = 'sine';
      o.frequency.value = midiHz(midi); o2.frequency.value = midiHz(midi) * 2.76;
      lp.type = 'lowpass'; lp.frequency.value = 1200 + 4000 * sc().bright * E.params.brightness;
      g.gain.setValueAtTime(0.0001, when);
      g.gain.exponentialRampToValueAtTime(vel * 0.22, when + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, when + dur);
      var g2 = ctx.createGain(); g2.gain.value = 0.12;
      o.connect(lp); o2.connect(g2); g2.connect(lp); lp.connect(g); g.connect(noteBus);
      o.start(when); o2.start(when); o.stop(when + dur + 0.1); o2.stop(when + dur + 0.1);
    }

    /* a slow pad swell: sine+triangle on a chord tone */
    function padNote(midi, when, dur, vel) {
      var o = ctx.createOscillator(), g = ctx.createGain(), o2 = ctx.createOscillator();
      o.type = 'sine'; o2.type = 'triangle'; o.frequency.value = midiHz(midi); o2.frequency.value = midiHz(midi) * 1.003;
      var g2 = ctx.createGain(); g2.gain.value = 0.4; o2.connect(g2);
      g.gain.setValueAtTime(0.0001, when);
      g.gain.linearRampToValueAtTime(vel * 0.12, when + dur * 0.4);
      g.gain.linearRampToValueAtTime(0.0001, when + dur);
      o.connect(g); g2.connect(g); g.connect(padBus);
      o.start(when); o2.start(when); o.stop(when + dur + 0.1); o2.stop(when + dur + 0.1);
    }

    function pick(arr) { return arr[Math.floor(rng() * arr.length)]; }
    function degree(s, oct) { return s.root + 12 * oct + pick(s.scale); }

    /* muted melody note: soft sine + quiet triangle, felt-piano-like */
    function melNote(midi, when, vel, dur) {
      if (sc().box) { boxNote(midi, when, vel); return; }
      var o = ctx.createOscillator(), o2 = ctx.createOscillator(), g = ctx.createGain(), lp = ctx.createBiquadFilter(), g2 = ctx.createGain();
      o.type = 'sine'; o2.type = 'triangle'; o.frequency.value = midiHz(midi); o2.frequency.value = midiHz(midi);
      g2.gain.value = 0.25; lp.type = 'lowpass'; lp.frequency.value = 900 + 1800 * sc().bright * E.params.brightness;
      g.gain.setValueAtTime(0.0001, when);
      g.gain.exponentialRampToValueAtTime(vel * 0.2, when + 0.025);
      g.gain.exponentialRampToValueAtTime(0.0001, when + dur);
      o.connect(lp); o2.connect(g2); g2.connect(lp); lp.connect(g); g.connect(melBus);
      o.start(when); o2.start(when); o.stop(when + dur + 0.1); o2.stop(when + dur + 0.1);
    }
    /* music box: a clear sine with a quiet inharmonic bell partial, quick attack, long gentle ring */
    function boxNote(midi, when, vel) {
      var o = ctx.createOscillator(), o2 = ctx.createOscillator(), g = ctx.createGain(), g2 = ctx.createGain(), lp = ctx.createBiquadFilter(), dur = 3.2;
      o.type = 'sine'; o2.type = 'sine'; o.frequency.value = midiHz(midi); o2.frequency.value = midiHz(midi) * 4.07;
      g2.gain.setValueAtTime(0.1, when); g2.gain.exponentialRampToValueAtTime(0.0001, when + 0.5);
      lp.type = 'lowpass'; lp.frequency.value = 2500 + 3000 * sc().bright * E.params.brightness;
      g.gain.setValueAtTime(0.0001, when); g.gain.exponentialRampToValueAtTime(vel * 0.17, when + 0.008); g.gain.exponentialRampToValueAtTime(0.0001, when + dur);
      o.connect(lp); o2.connect(g2); g2.connect(lp); lp.connect(g); g.connect(melBus);
      o.start(when); o2.start(when); o.stop(when + dur + 0.1); o2.stop(when + dur + 0.1);
    }
    /* glassy pad: two faintly detuned sines, very slow swell and fade, like breath in cold air */
    function glassNote(midi, when, dur, vel) {
      var g = ctx.createGain(), i;
      g.gain.setValueAtTime(0.0001, when); g.gain.linearRampToValueAtTime(vel * 0.07, when + dur * 0.45); g.gain.linearRampToValueAtTime(0.0001, when + dur);
      for (i = 0; i < 3; i++) {
        var o = ctx.createOscillator(), og = ctx.createGain();
        o.type = 'sine'; o.frequency.value = midiHz(midi) * [1, 1.004, 2][i]; og.gain.value = [1, 0.7, 0.25][i];
        o.connect(og); og.connect(g); o.start(when); o.stop(when + dur + 0.1);
      }
      g.connect(padBus);
    }
    function degMidi(s, d, oct) {
      var n = s.scale.length, o = Math.floor(d / n);
      return s.root + 12 * (oct + o) + s.scale[((d % n) + n) % n];
    }
    /* a short motif of scale degrees; contour pushes it up or down, it ends on a stable note */
    function newPhrase(s) {
      var len = 4 + Math.floor(rng() * 3), d = Math.floor(rng() * 3), notes = [], beats = [], i, step;
      for (i = 0; i < len; i++) {
        notes.push(d); beats.push(i === len - 1 ? 2 : (rng() < 0.3 ? 1.5 : 1));
        if (s.contour === 0) step = pick([-1, 1, 1, 2, -2]);
        else step = rng() < 0.7 ? s.contour : (rng() < 0.5 ? -s.contour : 2 * s.contour);
        d += step;
      }
      var tonic = [0, 2, 3][Math.floor(rng() * 3)], n = s.scale.length;
      notes[len - 1] = tonic + n * Math.floor(notes[len - 2] / n) + (s.contour > 0 ? n : 0) * 0;
      return { notes: notes, beats: beats };
    }
    function vary(ph, s) {
      var c = { notes: ph.notes.slice(), beats: ph.beats.slice() }, k = Math.floor(rng() * (c.notes.length - 1));
      c.notes[k] += rng() < 0.5 ? 1 : -1;
      return c;
    }

    /* a water bubble: a very short sine that glides upward, like a droplet in a brook */
    function bubble(when, lvl) {
      var o = ctx.createOscillator(), g = ctx.createGain(), f = 450 + Math.pow(rng(), 1.5) * 1900, dur = 0.05 + rng() * 0.08;
      o.type = 'sine'; o.frequency.setValueAtTime(f, when); o.frequency.exponentialRampToValueAtTime(f * (1.3 + rng() * 0.5), when + dur);
      g.gain.setValueAtTime(0.0001, when); g.gain.exponentialRampToValueAtTime(lvl, when + 0.012); g.gain.exponentialRampToValueAtTime(0.0001, when + dur + 0.03);
      o.connect(g); g.connect(dry); g.connect(wet); o.start(when); o.stop(when + dur + 0.1);
    }

    /* a leaf rustle: a few tiny dry crackles of high noise in quick succession */
    function rustle(when, lvl) {
      var n = 1 + Math.floor(rng() * 4);
      for (var i = 0; i < n; i++) {
        var t = when + i * (0.015 + rng() * 0.05), src = ctx.createBufferSource(), bp = ctx.createBiquadFilter(), g = ctx.createGain(), dur = 0.012 + rng() * 0.035;
        src.buffer = windBuf; bp.type = 'bandpass'; bp.frequency.value = 2500 + rng() * 4000; bp.Q.value = 1.2;
        g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(lvl * (0.4 + rng() * 0.6), t + 0.004); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        src.connect(bp); bp.connect(g); g.connect(dry); g.connect(wet); src.start(t, rng() * 5); src.stop(t + dur + 0.05);
      }
    }

    /* a quick rippling run of scale notes, like light on moving water */
    function ripple(s, when) {
      var n = 5 + Math.floor(rng() * 4), dir = rng() < 0.6 ? 1 : -1, d = Math.floor(rng() * 4) + (dir < 0 ? n : 0);
      for (var i = 0; i < n; i++) pluck(degMidi(s, d + dir * i, 2), when + i * (0.08 + rng() * 0.02), 0.3 - i * 0.015, 0.8);
    }

    /* a soft chirp, like a distant bird */
    function chirp(when) {
      var base = midiHz(88 + Math.floor(rng() * 6)), n = 2 + Math.floor(rng() * 3);
      for (var i = 0; i < n; i++) {
        var t = when + i * (0.11 + rng() * 0.05), o = ctx.createOscillator(), g = ctx.createGain();
        o.type = 'sine'; o.frequency.setValueAtTime(base * (1 + 0.08 * i), t); o.frequency.exponentialRampToValueAtTime(base * (1.15 + 0.08 * i), t + 0.09);
        g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.05, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
        o.connect(g); g.connect(noteBus); o.start(t); o.stop(t + 0.2);
      }
    }

    /* lookahead scheduler: notes are Poisson-ish, pads appear as the colony grows */
    function tick() {
      if (!ctx || !E.running) return;
      var s = sc(), p = E.params, c = E.state.colony, now = ctx.currentTime, horizon = now + 1.2;
      if (nextNote < now) nextNote = now + 0.2;
      while (nextNote < horizon) {
        var rate = s.density * p.density * (0.5 + c * 1.2);          // notes per second
        var gap = -Math.log(1 - rng()) / Math.max(0.02, rate);
        nextNote += Math.min(gap, 14);
        if (nextNote > horizon) break;
        var oct = s.oct[0] + Math.floor(rng() * (s.oct[1] - s.oct[0] + 1)) + 1;
        pluck(degree(s, oct), nextNote, 0.4 + rng() * 0.5, 1.5 + rng() * 2);
        if (c > 0.5 && rng() < 0.25) pluck(degree(s, oct + 1), nextNote + 0.18, 0.3, 2.5); // echo grace note
      }
      var ml = s.melody * p.melody;
      if (ml > 0) {
        if (mel.next < now) mel.next = now + 1.5;
        while (mel.next < horizon) {
          if (!mel.phrase || mel.idx >= mel.phrase.notes.length) {
            mel.phrase = mel.phrase && rng() < 0.65 ? vary(mel.phrase, s) : newPhrase(s);
            mel.idx = 0; mel.next += s.rest * (0.7 + rng() * 0.6);
            continue;
          }
          melNote(degMidi(s, mel.phrase.notes[mel.idx], s.melOct || 1), mel.next, 0.55 + rng() * 0.3, 1.6);
          mel.next += mel.phrase.beats[mel.idx] * s.beat; mel.idx++;
        }
      } else { mel.phrase = null; }
      if (s.stream > 0 && p.stream > 0) {
        if (nextBubble < now) nextBubble = now + 0.1;
        while (nextBubble < horizon) { bubble(nextBubble, p.stream * s.stream * (0.006 + rng() * 0.012)); nextBubble += -Math.log(1 - rng()) / 9; }
      }
      if (s.glass > 0) {
        if (nextGlass < now) nextGlass = now + 1;
        while (nextGlass < horizon) {
          var gd = 10 + rng() * 5;
          glassNote(s.root + 24 + pick(s.scale), nextGlass, gd, 0.8);
          if (rng() < 0.6) glassNote(s.root + 36 + pick(s.scale), nextGlass + 2 + rng() * 3, gd, 0.5);
          nextGlass += s.glass * (0.7 + rng() * 0.6);
        }
      }
      if (s.wind > 0 && p.wind > 0) {
        if (nextRustle < now) nextRustle = now + 0.3;
        while (nextRustle < horizon) {
          var gu = gustNow();
          if (rng() < 0.15 + gu * 0.85) rustle(nextRustle, p.wind * s.wind * (0.02 + 0.05 * gu));
          nextRustle += 0.1 + rng() * 0.5;
        }
      }
      if (s.ripple > 0) {
        if (nextRipple < now) nextRipple = now + 2 + rng() * s.ripple;
        while (nextRipple < horizon) { ripple(s, nextRipple); nextRipple += s.ripple * (0.6 + rng() * 0.8); }
      }
      var br = s.birds * p.birds;
      if (br > 0) { if (nextBird < now) nextBird = now + 3 + rng() * 6; while (nextBird < horizon) { chirp(nextBird); nextBird += (8 + rng() * 14) / br; } }
      if (nextPad < now) nextPad = now + 0.5;
      if (c > 0.2 && nextPad < horizon) {
        var voices = 1 + Math.floor(c * 3);
        for (var i = 0; i < voices; i++) padNote(s.root + 12 + s.scale[(i * 2 + Math.floor(rng() * 2)) % s.scale.length], nextPad + i * 0.7, 8 + rng() * 4, 0.6);
        nextPad += 9 - c * 3;
      }
    }

    E.start = function () {
      ensure();
      if (ctx.state === 'suspended') ctx.resume();
      if (E.running) return;
      E.running = true; applyParams(true);
      timer = setInterval(tick, 250); tick();
    };
    E.stop = function () { E.running = false; clearInterval(timer); if (ctx) ctx.suspend(); };
    E.setMuted = function (m) { E.muted = !!m; applyParams(true); };
    E.setState = function (st) { if (st.season && st.season !== E.state.season) mel.phrase = null; Object.assign(E.state, st); applyParams(); };
    E.set = function (p) { Object.assign(E.params, p); applyParams(true); };
    E.reseed = function (n) { rng = mulberry32(n | 0); };
    E.isRunning = function () { return E.running; };
    E.getContext = function () { return ctx; };
    E.master = function () { ensure(); return out; };

    /* one-shot sounds */
    E.stinger = function (name) {
      if (!ctx || !E.running) return;
      var t = ctx.currentTime + 0.05, s = sc(), i;
      if (name === 'fruit') {
        for (i = 0; i < 5; i++) pluck(s.root + 36 + s.scale[i % s.scale.length] + (i > 3 ? 12 : 0), t + i * 0.13, 0.9, 4);
      } else if (name === 'treeDeath') {
        for (i = 0; i < 4; i++) pluck(s.root + 24 + [9, 7, 4, 0][i], t + i * 0.5, 0.7, 5);
        padNote(s.root + 12, t, 7, 0.8);
      } else if (name === 'drought') {
        padNote(s.root + 12, t, 9, 0.8); padNote(s.root + 19, t + 0.5, 9, 0.8);  // open fifth, soft
      } else if (name === 'rain') {
        var src = ctx.createBufferSource(); src.buffer = noiseBuf(3);
        var hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 2500;
        var g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.1, t + 1.2); g.gain.linearRampToValueAtTime(0.0001, t + 3);
        src.connect(hp); hp.connect(g); g.connect(stingBus); src.start(t);
      }
    };

    /* WAV export of N seconds of one season (offline render of the same graph is
       costly to duplicate, so the lab records the live output instead; see music-lab.html) */
    return E;
  }

  root.HyphaeAudio = { create: create, DEFAULTS: DEFAULTS, SEASONS: SEASONS };
  if (typeof module !== 'undefined') module.exports = root.HyphaeAudio;
})(typeof window !== 'undefined' ? window : globalThis);
