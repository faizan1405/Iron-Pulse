/* ============================================================
   IRONPULSE — unified scroll engine + interactive effects
   Performance-tuned: capped particles, paused offscreen FX,
   cached layout, rAF-throttled scroll, low-power fallback.
   ============================================================ */

const root = document.documentElement;
const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ===== LOW-POWER DETECTION =====
   Disables expensive effects on weak hardware or via Save-Data. */
const lowPower = (() => {
  const cores = navigator.hardwareConcurrency || 4;
  const mem   = navigator.deviceMemory || 4;          // GB; not in all browsers
  const conn  = navigator.connection || {};
  const saveData = !!conn.saveData;
  return cores <= 2 || mem <= 1 || saveData;
})();
if (lowPower) document.body.classList.add('low-power');


/* ===== PARTICLE NETWORK BACKGROUND =====
   - Capped count (40 desktop / 24 mobile)
   - Skipped entirely on low-power devices
   - Paused via rAF gating when canvas leaves viewport */
(function particleNetwork() {
  if (lowPower || prefersReduced) return;
  const canvas = document.getElementById('particles');
  if (!canvas) return;

  const ctx = canvas.getContext('2d', { alpha: true });
  let particles = [];
  let w, h;
  const COUNT = window.innerWidth < 768 ? 24 : 40;
  const MAX_DIST = 130;
  const MAX_DIST_SQ = MAX_DIST * MAX_DIST;     // skip sqrt in inner loop
  let visible = true;
  let rafId = 0;

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5); // cap DPR
    w = window.innerWidth;
    h = window.innerHeight;
    canvas.width  = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
    canvas.style.width  = w + 'px';
    canvas.style.height = h + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  function init() {
    particles = [];
    for (let i = 0; i < COUNT; i++) {
      particles.push({
        x: Math.random() * w,
        y: Math.random() * h,
        vx: (Math.random() - 0.5) * 0.4,
        vy: (Math.random() - 0.5) * 0.4,
        r: Math.random() * 1.6 + 0.6,
      });
    }
  }
  function draw() {
    if (!visible) { rafId = 0; return; }
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.6)';
    for (let i = 0, n = particles.length; i < n; i++) {
      const p = particles[i];
      p.x += p.vx; p.y += p.vy;
      if (p.x < 0 || p.x > w) p.vx *= -1;
      if (p.y < 0 || p.y > h) p.vy *= -1;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.lineWidth = 0.6;
    for (let i = 0, n = particles.length; i < n; i++) {
      const a = particles[i];
      for (let j = i + 1; j < n; j++) {
        const b = particles[j];
        const dx = a.x - b.x;
        const dy = a.y - b.y;
        const d2 = dx * dx + dy * dy;
        if (d2 < MAX_DIST_SQ) {
          const opacity = (1 - Math.sqrt(d2) / MAX_DIST) * 0.25;
          ctx.strokeStyle = 'rgba(255, 46, 99, ' + opacity + ')';
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
        }
      }
    }
    rafId = requestAnimationFrame(draw);
  }
  function start() {
    if (!rafId) { rafId = requestAnimationFrame(draw); }
  }

  resize(); init(); start();
  window.addEventListener('resize', () => { resize(); init(); });

  // Pause while the canvas (anchored to the hero viewport) is off-screen.
  const io = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    if (visible) start();
  }, { rootMargin: '100px' });
  io.observe(canvas);
})();


/* ===== CURSOR SPOTLIGHT ===== */
(function spotlight() {
  const el = document.getElementById('spotlight');
  if (!el || prefersReduced || lowPower) return;
  if (window.matchMedia('(hover: none)').matches) { el.style.display = 'none'; return; }

  let tx = window.innerWidth / 2, ty = window.innerHeight / 2;
  let cx = tx, cy = ty;
  let moving = true;

  window.addEventListener('mousemove', (e) => { tx = e.clientX; ty = e.clientY; moving = true; }, { passive: true });
  window.addEventListener('mouseleave', () => { el.style.opacity = 0; });
  window.addEventListener('mouseenter', () => { el.style.opacity = 0.85; });

  function tick() {
    cx += (tx - cx) * 0.12;
    cy += (ty - cy) * 0.12;
    el.style.transform = 'translate(' + cx + 'px,' + cy + 'px) translate(-50%, -50%)';
    // Stop the loop once the spotlight settles
    if (Math.abs(tx - cx) > 0.5 || Math.abs(ty - cy) > 0.5) requestAnimationFrame(tick);
    else moving = false;
  }
  // Restart loop only on input
  window.addEventListener('mousemove', () => { if (!moving) { moving = true; requestAnimationFrame(tick); } }, { passive: true });
  tick();
})();


/* ===== UNIFIED SCROLL ENGINE =====
   One rAF tick per scroll, layout reads cached. */
(function scrollEngine() {
  const heroDumbbell = document.getElementById('heroDumbbell');
  const heroContent  = document.getElementById('heroContent');
  const ctaDumbbell  = document.getElementById('ctaDumbbell');
  const trackerThumb = document.getElementById('trackerThumb');
  const trackerPct   = document.getElementById('trackerPct');
  const trackerLbl   = document.getElementById('trackerSection');
  const nav          = document.querySelector('.nav');
  const floats       = Array.from(document.querySelectorAll('.float-icon'));
  const sectionsArr  = Array.from(document.querySelectorAll('[data-section]'));

  // --- Pre-compute and cache section ranges so the rAF loop never triggers layout.
  let sectionRanges = [];
  let docH = 1;
  let vh = window.innerHeight;

  function measure() {
    vh = window.innerHeight;
    docH = (document.documentElement.scrollHeight - vh) || 1;
    sectionRanges = sectionsArr.map((s) => {
      const top = s.offsetTop;
      return { el: s, top, bot: top + s.offsetHeight, name: s.dataset.section };
    });
  }

  let lastY = window.scrollY;
  let lerpedY = lastY;
  let pending = false;
  let running = true;
  let currentSection = '';

  function onScroll() {
    lastY = window.scrollY;
    if (!pending && running) {
      pending = true;
      requestAnimationFrame(update);
    }
  }

  function update() {
    pending = false;
    lerpedY += (lastY - lerpedY) * 0.20;
    const y = lerpedY;
    const progress = Math.min(1, Math.max(0, y / docH));

    // Single :root write per frame for things that don't move much
    root.style.setProperty('--scroll-progress', progress.toFixed(4));

    if (nav) nav.classList.toggle('scrolled', y > 30);

    if (trackerThumb) {
      trackerThumb.style.setProperty('--thumb-rot', (y * 0.45) + 'deg');
    }
    if (trackerPct) trackerPct.textContent = Math.round(progress * 100) + '%';

    // Active section label (cached ranges, no layout reads)
    const mid = y + vh * 0.4;
    let active = currentSection;
    for (let i = 0, n = sectionRanges.length; i < n; i++) {
      const r = sectionRanges[i];
      if (mid >= r.top && mid < r.bot) { active = r.name; break; }
    }
    if (active && active !== currentSection && trackerLbl) {
      trackerLbl.style.opacity = '0';
      const nextName = active;
      setTimeout(() => {
        trackerLbl.textContent = nextName;
        trackerLbl.style.opacity = '1';
      }, 160);
      currentSection = active;
    }

    // Hero parallax — only while hero is roughly on screen
    if (y < vh * 1.2) {
      const heroP = Math.min(1, y / vh);
      if (heroDumbbell) {
        heroDumbbell.style.transform =
          'translate(-50%, calc(-50% + ' + (y * 0.25) + 'px)) rotate(' + (y * 0.18) + 'deg)';
        heroDumbbell.style.opacity = (0.09 * (1 - heroP * 0.85)).toFixed(3);
      }
      if (heroContent) {
        heroContent.style.transform = 'translate3d(0,' + (y * 0.22) + 'px,0)';
        heroContent.style.opacity = Math.max(0, 1 - heroP * 1.1).toFixed(3);
      }
    }

    // Parallax floating gym objects
    for (let i = 0, n = floats.length; i < n; i++) {
      const f = floats[i];
      const speed = parseFloat(f.dataset.speed)  || 0;
      const rot   = parseFloat(f.dataset.rotate) || 0;
      f.style.transform = 'translate3d(0,' + (y * speed) + 'px,0) rotate(' + (y * rot) + 'deg)';
    }

    // CTA dumbbell rotation linked to scroll
    if (ctaDumbbell) {
      ctaDumbbell.style.setProperty('--cta-rot', (-20 + progress * 60) + 'deg');
    }

    // Keep loop alive only while lerp is still catching up
    if (Math.abs(lastY - lerpedY) > 0.5 && running) {
      pending = true;
      requestAnimationFrame(update);
    }
  }

  // Pause the rAF loop entirely while the tab is hidden
  document.addEventListener('visibilitychange', () => {
    running = !document.hidden;
    if (running) onScroll();
  });

  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', () => { measure(); onScroll(); }, { passive: true });

  measure();
  update();
})();


/* ===== SECTION BG-ACTIVE OBSERVER =====
   Adds .bg-active to sections near the viewport so their FX run.
   Removes it when they leave so the GPU can rest. */
(function sectionFx() {
  const sections = document.querySelectorAll('section');
  const io = new IntersectionObserver((entries) => {
    entries.forEach((e) => e.target.classList.toggle('bg-active', e.isIntersecting));
  }, { rootMargin: '120px 0px' });
  sections.forEach((s) => io.observe(s));
})();


/* ===== REVEAL ON SCROLL ===== */
(function reveal() {
  const items = document.querySelectorAll('.reveal');
  const io = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (entry.isIntersecting) {
        entry.target.classList.add('in-view');
        io.unobserve(entry.target);
      }
    });
  }, { threshold: 0.12, rootMargin: '0px 0px -80px 0px' });
  items.forEach((el) => io.observe(el));

  // Hero h1: trigger inner line stagger when visible
  const h1 = document.querySelector('.hero h1');
  if (h1) {
    h1.querySelectorAll('.h-line').forEach((line, i) => line.style.setProperty('--i', i));
    const io2 = new IntersectionObserver((entries) => {
      entries.forEach((e) => {
        if (e.isIntersecting) {
          h1.classList.add('in-view');
          io2.unobserve(h1);
        }
      });
    }, { threshold: 0.2 });
    io2.observe(h1);
  }
})();


/* ===== STAT COUNTERS (hero) ===== */
(function counters() {
  const nums = document.querySelectorAll('.stat-num');
  const io = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (!entry.isIntersecting) return;
      const el = entry.target;
      const target = parseInt(el.dataset.target, 10);
      const duration = 1800;
      const start = performance.now();
      function step(now) {
        const t = Math.min((now - start) / duration, 1);
        const eased = 1 - Math.pow(1 - t, 3);
        const value = Math.floor(eased * target);
        el.textContent = value.toLocaleString() + (target >= 1000 ? '+' : '');
        if (t < 1) requestAnimationFrame(step);
      }
      requestAnimationFrame(step);
      io.unobserve(el);
    });
  }, { threshold: 0.5 });
  nums.forEach((n) => io.observe(n));
})();


/* ===== PROGRESS BAR FILL ===== */
(function progressBars() {
  const rows = document.querySelectorAll('.progress-row');
  const io = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (!entry.isIntersecting) return;
      const row = entry.target;
      const pct  = parseInt(row.dataset.pct, 10) || 0;
      const fill = row.querySelector('.progress-fill');
      const glow = row.querySelector('.progress-glow');
      const num  = row.querySelector('.pv-num');
      const i = parseInt(getComputedStyle(row).getPropertyValue('--i')) || 0;

      setTimeout(() => {
        if (fill) fill.style.width = pct + '%';
        if (glow) glow.style.width = pct + '%';
        if (num) {
          const dur = 1600;
          const start = performance.now();
          function step(now) {
            const t = Math.min((now - start) / dur, 1);
            const eased = 1 - Math.pow(1 - t, 3);
            num.textContent = Math.floor(eased * pct);
            if (t < 1) requestAnimationFrame(step);
          }
          requestAnimationFrame(step);
        }
      }, i * 140);

      io.unobserve(row);
    });
  }, { threshold: 0.4 });
  rows.forEach((r) => io.observe(r));
})();


/* ===== HEARTBEAT DRAW ===== */
(function heartbeat() {
  document.querySelectorAll('.heartbeat-divider').forEach((d) => {
    const path = d.querySelector('.hb-path');
    if (path && path.getTotalLength) {
      try {
        const len = Math.ceil(path.getTotalLength());
        path.style.setProperty('--hb-length', len);
      } catch (e) {}
    }
  });
})();


/* ===== NAV LINK ACTIVE STATE ===== */
(function navActive() {
  const links = document.querySelectorAll('.nav-links a[href^="#"]');
  const map = new Map();
  links.forEach((a) => {
    const id = a.getAttribute('href').slice(1);
    const t = document.getElementById(id);
    if (t) map.set(t, a);
  });
  if (!map.size) return;

  const io = new IntersectionObserver((entries) => {
    entries.forEach((e) => {
      const a = map.get(e.target);
      if (!a) return;
      if (e.isIntersecting) {
        links.forEach((l) => l.style.color = '');
        a.style.color = 'var(--fg)';
      }
    });
  }, { threshold: 0.5 });
  map.forEach((_, t) => io.observe(t));
})();


/* ===== MOBILE MENU ===== */
(function mobileMenu() {
  const toggle = document.getElementById('menuToggle');
  const links = document.querySelector('.nav-links');
  if (!toggle) return;
  toggle.addEventListener('click', () => {
    toggle.classList.toggle('open');
    links.classList.toggle('open');
  });
  links.querySelectorAll('a').forEach((a) =>
    a.addEventListener('click', () => {
      toggle.classList.remove('open');
      links.classList.remove('open');
    })
  );
})();


/* ===== CARD GLOW (radial hover) ===== */
(function cardGlow() {
  if (window.matchMedia('(hover: none)').matches) return;
  document.querySelectorAll('.program-card, .price-card, .cta-card').forEach((card) => {
    card.addEventListener('mousemove', (e) => {
      const rect = card.getBoundingClientRect();
      const x = ((e.clientX - rect.left) / rect.width) * 100;
      const y = ((e.clientY - rect.top) / rect.height) * 100;
      card.style.setProperty('--mx', x + '%');
      card.style.setProperty('--my', y + '%');
    }, { passive: true });
  });
})();


/* ===== SUBTLE 3D TILT (program cards) ===== */
(function tilt() {
  if (prefersReduced || lowPower) return;
  if (window.matchMedia('(hover: none)').matches) return;
  document.querySelectorAll('[data-tilt]').forEach((card) => {
    card.addEventListener('mousemove', (e) => {
      const rect = card.getBoundingClientRect();
      const x = (e.clientX - rect.left) / rect.width - 0.5;
      const y = (e.clientY - rect.top) / rect.height - 0.5;
      card.style.transform =
        'translateY(-6px) perspective(800px) rotateX(' + (-y * 4) + 'deg) rotateY(' + (x * 4) + 'deg)';
    }, { passive: true });
    card.addEventListener('mouseleave', () => { card.style.transform = ''; });
  });
})();
