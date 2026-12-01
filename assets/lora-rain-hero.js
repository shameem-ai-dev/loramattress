/* LORA — "Undisturbed Sleep" hero: starts the intro sequence and draws live storm rain,
   wind gusts, glass water droplets & raindrop splash rings on the outside window glass.
   Pauses when off-screen or hidden. */
(function () {
  'use strict';
  var hero = document.getElementById('lora-float');
  if (!hero || !hero.classList.contains('lrh')) return;

  // Start the copy sequence once the photo is ready (or after 1.2 s at most)
  var img = hero.querySelector('.lrh-scene img');
  var started = false;
  function play() { if (started) return; started = true; hero.classList.add('is-play'); }
  if (img && !img.complete) { img.addEventListener('load', play); img.addEventListener('error', play); setTimeout(play, 500); }
  else play();

  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var canvas = hero.querySelector('.lrh-rain');
  if (!canvas || reduce) return;
  var ctx = canvas.getContext('2d');
  var drops = [], beads = [], splashes = [], W = 0, H = 0, dpr = 1, running = false, visible = true, raf = 0, t = 0;

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    W = hero.clientWidth; H = hero.clientHeight;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    var count = Math.round(Math.min(400, (W * H) / 2800));
    drops = [];
    for (var i = 0; i < count; i++) drops.push(newDrop(true));
    var beadCount = Math.round(Math.min(70, (W * H) / 18000));
    beads = [];
    for (var j = 0; j < beadCount; j++) beads.push(newBead(true));
    splashes = [];
    for (var k = 0; k < 18; k++) splashes.push(newSplash(true));
  }
  function newDrop(anywhere) {
    var z = Math.random();
    return {
      x: Math.random() * (W + 260) - 80,
      y: anywhere ? Math.random() * H : -25 - Math.random() * 120,
      len: 12 + z * 28,
      v: 10 + z * 15,
      a: 0.13 + z * 0.30,
      w: 0.6 + z * 0.95
    };
  }
  function newBead(anywhere) {
    return {
      x: Math.random() * W,
      y: anywhere ? Math.random() * H : -10 - Math.random() * 150,
      r: 1.2 + Math.random() * 1.7,
      vy: 0.7 + Math.random() * 1.6,
      wobble: Math.random() * Math.PI * 2
    };
  }
  function newSplash(anywhere) {
    return {
      x: Math.random() * W,
      y: Math.random() * H,
      r: anywhere ? Math.random() * 10 : 1,
      maxR: 7 + Math.random() * 9,
      vr: 0.25 + Math.random() * 0.35
    };
  }

  function frame() {
    if (!running) return;
    t += 0.03;
    var wind = -2.1 + Math.sin(t) * 0.85; // swirling monsoon gust
    ctx.clearRect(0, 0, W, H);
    ctx.lineCap = 'round';

    // 1. Heavy windswept storm rain outside
    for (var i = 0; i < drops.length; i++) {
      var d = drops[i];
      ctx.strokeStyle = 'rgba(205,222,255,' + d.a + ')';
      ctx.lineWidth = d.w;
      ctx.beginPath();
      ctx.moveTo(d.x, d.y);
      ctx.lineTo(d.x + wind * (d.len / 10), d.y + d.len);
      ctx.stroke();
      d.y += d.v; d.x += wind * (d.v / 10);
      if (d.y > H + 25 || d.x < -140) drops[i] = newDrop(false);
    }

    // 2. Water droplets trickling down the window glass
    for (var j = 0; j < beads.length; j++) {
      var b = beads[j];
      ctx.fillStyle = 'rgba(220,235,255,0.40)';
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(200,220,255,0.14)';
      ctx.lineWidth = b.r * 0.8;
      ctx.beginPath();
      ctx.moveTo(b.x, b.y);
      ctx.lineTo(b.x, b.y - 16);
      ctx.stroke();
      b.y += b.vy;
      b.x += Math.sin(t * 2 + b.wobble) * 0.28;
      if (b.y > H + 20) beads[j] = newBead(false);
    }

    // 3. Raindrop impact splash rings on the glass (subtle visual storm noise)
    for (var k = 0; k < splashes.length; k++) {
      var s = splashes[k];
      var alpha = Math.max(0, (1 - s.r / s.maxR) * 0.28);
      ctx.strokeStyle = 'rgba(215,232,255,' + alpha + ')';
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
      ctx.stroke();
      s.r += s.vr;
      if (s.r >= s.maxR) splashes[k] = newSplash(false);
    }

    raf = requestAnimationFrame(frame);
  }
  function update() {
    var should = visible && document.visibilityState === 'visible';
    if (should && !running) { running = true; raf = requestAnimationFrame(frame); }
    else if (!should && running) { running = false; cancelAnimationFrame(raf); }
  }
  resize();
  var rt; window.addEventListener('resize', function () { clearTimeout(rt); rt = setTimeout(resize, 150); }, { passive: true });
  document.addEventListener('visibilitychange', update);
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(function (en) { visible = en[0].isIntersecting; update(); }, { threshold: 0.02 }).observe(hero);
  }
  update();
})();
