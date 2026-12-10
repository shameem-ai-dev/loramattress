/* =========================================================
   LORA — 3-step checkout (clean, uncluttered, mobile-first)
     1. Your Order     → items, coupon, total
     2. Verify Mobile  → OTP sent & entered right here (no extra pop-up)
     3. Delivery & Pay → name, address, payment, place order
   Built on top of the existing checkout markup: fields keep their ids,
   so all existing validation / order / payment code keeps working.
   ========================================================= */
(function () {
  'use strict';
  if (window.__loraCheckoutSteps) return;
  window.__loraCheckoutSteps = true;

  var $ = function (s, r) { return (r || document).querySelector(s); };
  var root, modal, form, panes = {}, stepEls = {}, current = 1, resumeStep = 0;
  var otpChannel = 'sms', otpCooldownTimer = null, otpSentFor = '', webOtpAbort = null, verifying = false;

  function el(tag, attrs, html) {
    var e = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) { e.setAttribute(k, attrs[k]); });
    if (html != null) e.innerHTML = html;
    return e;
  }
  function phoneVal() { var p = $('#chk-customer-phone'); return p ? p.value.replace(/\D/g, '').slice(-10) : ''; }
  function isVerified() {
    var ph = phoneVal();
    return ph.length === 10 && typeof window.isCheckoutPhoneVerified === 'function' && window.isCheckoutPhoneVerified(ph);
  }
  function totalText() {
    var p = $('#chk-summary-price');
    if (!p) return '';
    var m = (p.innerText || p.textContent || '').match(/₹\s?[\d,]+/g);
    return m ? m[m.length - 1].replace(/\s/g, '') : '';
  }
  function itemCount() {
    var list = document.querySelectorAll('#chk-items-list > *');
    var n = 0;
    list.forEach(function (x) { if (!/free gift/i.test(x.innerText || '')) n++; });
    return n || 1;
  }

  // ---------------------------------------------------------------- build
  function build() {
    modal = $('#checkout-modal');
    form = $('#storefront-checkout-form');
    var formView = $('#checkout-form-view');
    var card = $('#chk-order-items-card');
    var phoneInput = $('#chk-customer-phone');
    if (!modal || !form || !formView || !card || !phoneInput) return false;

    root = formView;
    root.classList.add('lcs');

    // stepper
    var stepper = el('ol', { class: 'lcs-stepper', 'aria-label': 'Checkout steps' });
    [['1', 'Order'], ['2', 'Verify'], ['3', 'Delivery & Pay']].forEach(function (s) {
      var li = el('li', { 'data-step': s[0] }, '<span class="lcs-dot">' + s[0] + '</span><span class="lcs-lbl">' + s[1] + '</span>');
      li.addEventListener('click', function () { if (li.classList.contains('is-done')) goTo(+s[0]); });
      stepEls[s[0]] = li;
      stepper.appendChild(li);
    });
    root.insertBefore(stepper, root.firstChild);

    // panes inside the form
    panes[1] = el('div', { class: 'lcs-pane', 'data-pane': '1' });
    panes[2] = el('div', { class: 'lcs-pane', 'data-pane': '2' });
    panes[3] = el('div', { class: 'lcs-pane', 'data-pane': '3' });
    var existing = Array.prototype.slice.call(form.childNodes);
    existing.forEach(function (n) { panes[3].appendChild(n); });
    form.appendChild(panes[1]); form.appendChild(panes[2]); form.appendChild(panes[3]);

    // ---- Step 1: order
    panes[1].appendChild(card);       // coupon box (checkout-coupon.js) is inserted right after this card
    var bar1 = el('div', { class: 'lcs-bar' },
      '<div class="lcs-bar-total"><small>Total</small><strong id="lcs-total-1"></strong></div>' +
      '<button type="button" class="lcs-primary" id="lcs-next-1">Continue <span aria-hidden="true">→</span></button>');
    panes[1].appendChild(bar1);
    $('#lcs-next-1', bar1).addEventListener('click', function () { goTo(isVerified() ? 3 : 2); });

    // ---- Step 2: verify mobile (inline OTP)
    var banner = $('#checkout-auth-banner');
    if (banner) banner.classList.add('lcs-hide');
    var phoneBlock = phoneInput.closest('.checkout-input-block');
    var vc = $('#chk-phone-verify-container'); if (vc) vc.classList.add('lcs-hide');
    var notice = $('#chk-saved-profile-notice'); if (notice) notice.classList.add('lcs-hide');
    panes[2].appendChild(el('div', { class: 'lcs-head' },
      '<h4>Verify your mobile number</h4><p>We send a 6-digit code by SMS. It confirms your order and lets us share delivery updates.</p>'));
    if (phoneBlock) panes[2].appendChild(phoneBlock);
    panes[2].appendChild(el('div', { class: 'lcs-otp', id: 'lcs-otp' },
      '<div class="lcs-verified" id="lcs-verified" hidden>✓ <span id="lcs-verified-num"></span> verified</div>' +
      '<div class="lcs-otp-entry" id="lcs-otp-entry" hidden>' +
        '<label for="lcs-otp-input">Enter the 6-digit code sent to <strong id="lcs-otp-to"></strong></label>' +
        '<input id="lcs-otp-input" type="text" inputmode="numeric" pattern="[0-9]*" maxlength="6" autocomplete="one-time-code" placeholder="••••••" aria-label="6-digit OTP">' +
        '<div class="lcs-otp-row"><button type="button" class="lcs-link" id="lcs-resend" disabled>Resend code</button>' +
        '<button type="button" class="lcs-link" id="lcs-change">Change number</button></div>' +
      '</div>' +
      '<div class="lcs-msg" id="lcs-otp-msg" role="status" aria-live="polite"></div>'));
    var bar2 = el('div', { class: 'lcs-bar' },
      '<button type="button" class="lcs-back" id="lcs-back-2">← Back</button>' +
      '<button type="button" class="lcs-primary" id="lcs-next-2">Send OTP</button>');
    panes[2].appendChild(bar2);
    $('#lcs-back-2').addEventListener('click', function () { goTo(1); });
    $('#lcs-next-2').addEventListener('click', onStep2Primary);
    $('#lcs-resend').addEventListener('click', function () { sendOtp(true); });
    $('#lcs-change').addEventListener('click', function () { resetOtp(); var p = $('#chk-customer-phone'); if (p) { p.focus(); p.select && p.select(); } });
    var otpInput = $('#lcs-otp-input');
    otpInput.addEventListener('input', function () {
      otpInput.value = otpInput.value.replace(/\D/g, '').slice(0, 6);
      if (otpInput.value.length === 6) verifyOtp(otpInput.value);
    });
    phoneInput.addEventListener('input', function () {
      if (otpSentFor && phoneVal() !== otpSentFor) resetOtp();
      refreshStep2();
    });
    phoneInput.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); onStep2Primary(); } });

    // ---- Step 3: delivery & payment — recap + payment cards
    var recap = el('div', { class: 'lcs-recap', id: 'lcs-recap' });
    panes[3].insertBefore(recap, panes[3].firstChild);
    var titles = panes[3].querySelectorAll('.chk-section-title');
    var names = ['Your name', 'Delivery address', 'How would you like to pay?'];
    titles.forEach(function (t, i) { if (names[i]) t.textContent = names[i]; });
    var rzBadges = $('#razorpay-method-badges'); if (rzBadges) rzBadges.classList.add('lcs-hide');
    buildPaymentCards();
    var submit = $('#btn-submit-order');
    if (submit) {
      var bar3 = el('div', { class: 'lcs-bar lcs-bar-submit' });
      submit.parentNode.insertBefore(bar3, submit);
      bar3.appendChild(submit);
    }

    // Enter key must never submit the order from steps 1–2
    form.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && current < 3 && e.target && e.target.tagName === 'INPUT') e.preventDefault();
    }, true);
    // If the order handler rejects the phone, take the customer to step 2
    form.addEventListener('submit', function () {
      setTimeout(function () {
        var err = $('#err-customer-phone');
        if ((err && err.textContent.trim()) || !isVerified()) { goTo(2); }
      }, 60);
    }, true);

    // Open / close detection
    var wasOpen = false;
    var check = function () {
      var open = modal.classList.contains('active') && getComputedStyle(modal).display !== 'none';
      if (open && !wasOpen) { goTo(resumeStep || 1); resumeStep = 0; }
      if (!open && wasOpen) stopWebOtp();
      wasOpen = open;
    };
    new MutationObserver(check).observe(modal, { attributes: true, attributeFilter: ['class', 'style'] });
    check();

    // keep step-1 total + payment cards fresh (checkout code re-renders prices)
    setInterval(function () {
      if (!wasOpen) return;
      var t = $('#lcs-total-1'); if (t) t.textContent = totalText();
      syncPaymentCards();
      if (current === 3) renderRecap();
    }, 700);

    var css = el('style', null, CSS);
    document.head.appendChild(css);
    return true;
  }

  // ---------------------------------------------------------------- navigation
  function goTo(n) {
    if (n === 3 && !isVerified()) n = 2;
    current = n;
    root.setAttribute('data-step', String(n));
    [1, 2, 3].forEach(function (i) {
      panes[i].hidden = i !== n;
      var li = stepEls[i];
      li.classList.toggle('is-active', i === n);
      li.classList.toggle('is-done', i < n);
      li.setAttribute('aria-current', i === n ? 'step' : 'false');
    });
    var card = $('.checkout-modal-card', modal);
    if (card) card.scrollTop = 0;
    if (n === 1) { var t = $('#lcs-total-1'); if (t) t.textContent = totalText(); }
    if (n === 2) { refreshStep2(); setTimeout(function () { var p = $('#chk-customer-phone'); if (p && !isVerified() && !otpSentFor) p.focus(); }, 120); }
    if (n === 3) {
      stopWebOtp();
      var nm = $('#chk-customer-name');
      if (nm && /^lora sleeper$/i.test(nm.value.trim())) nm.value = '';
      renderRecap();
      syncPaymentCards();
      setTimeout(function () {
        var first = ['#chk-customer-name', '#chk-customer-pincode', '#chk-customer-house', '#chk-customer-street']
          .map(function (s) { return $(s); }).find(function (x) { return x && !x.value.trim(); });
        if (first && window.innerWidth > 768) first.focus();
      }, 150);
    }
    if (window.loraTrack) window.loraTrack('CheckoutStep', { content_category: 'step_' + n });
  }

  function renderRecap() {
    var r = $('#lcs-recap'); if (!r) return;
    var n = itemCount();
    r.innerHTML =
      '<div class="lcs-recap-row"><span>🛏️ ' + n + ' item' + (n > 1 ? 's' : '') + ' · <strong>' + totalText() + '</strong></span>' +
      '<button type="button" class="lcs-link" data-go="1">Edit</button></div>' +
      '<div class="lcs-recap-row"><span>📱 +91 ' + phoneVal() + ' <em>✓ verified</em></span>' +
      '<button type="button" class="lcs-link" data-go="2">Change</button></div>';
    r.querySelectorAll('[data-go]').forEach(function (b) {
      b.addEventListener('click', function () {
        if (b.getAttribute('data-go') === '2') resetOtp(true);
        goTo(+b.getAttribute('data-go'));
      });
    });
  }

  // ---------------------------------------------------------------- step 2: OTP
  function refreshStep2() {
    var verified = isVerified();
    var v = $('#lcs-verified'), entry = $('#lcs-otp-entry'), btn = $('#lcs-next-2');
    if (!v || !btn) return;
    v.hidden = !verified;
    if (verified) {
      $('#lcs-verified-num').textContent = '+91 ' + phoneVal();
      if (entry) entry.hidden = true;
      btn.textContent = 'Continue →';
      btn.disabled = false;
    } else if (otpSentFor && otpSentFor === phoneVal()) {
      btn.textContent = verifying ? 'Verifying…' : 'Verify & Continue';
      btn.disabled = verifying;
    } else {
      btn.textContent = 'Send OTP';
      btn.disabled = false;
    }
  }
  function msg(text, kind) {
    var m = $('#lcs-otp-msg'); if (!m) return;
    m.textContent = text || '';
    m.className = 'lcs-msg' + (kind ? ' is-' + kind : '');
  }
  function onStep2Primary() {
    if (isVerified()) { goTo(3); return; }
    if (otpSentFor && otpSentFor === phoneVal()) {
      var code = ($('#lcs-otp-input').value || '').replace(/\D/g, '');
      if (code.length === 6) verifyOtp(code); else { msg('Please enter the 6-digit code from the SMS.', 'warn'); $('#lcs-otp-input').focus(); }
      return;
    }
    sendOtp(false);
  }
  function resetOtp(keepNumber) {
    otpSentFor = '';
    stopWebOtp();
    clearInterval(otpCooldownTimer);
    var entry = $('#lcs-otp-entry'); if (entry) entry.hidden = true;
    var inp = $('#lcs-otp-input'); if (inp) inp.value = '';
    msg('');
    refreshStep2();
  }
  function startCooldown(sec) {
    var b = $('#lcs-resend'); if (!b) return;
    clearInterval(otpCooldownTimer);
    var left = sec;
    b.disabled = true; b.textContent = 'Resend in ' + left + 's';
    otpCooldownTimer = setInterval(function () {
      left--;
      if (left <= 0) { clearInterval(otpCooldownTimer); b.disabled = false; b.textContent = 'Resend code'; }
      else b.textContent = 'Resend in ' + left + 's';
    }, 1000);
  }
  function sendOtp(isResend) {
    var ph = phoneVal();
    var err = $('#err-customer-phone');
    if (!/^[6-9]\d{9}$/.test(ph)) {
      if (err) err.textContent = 'Enter a valid 10-digit mobile number.';
      var p = $('#chk-customer-phone'); if (p) { p.classList.add('is-invalid'); p.focus(); }
      return;
    }
    if (err) err.textContent = '';
    var btn = $('#lcs-next-2');
    btn.disabled = true; btn.textContent = 'Sending…';
    msg('');
    fetch('/api/otp/send', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: ph, channel: otpChannel })
    }).then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { return { ok: r.ok, d: d }; }); })
      .then(function (res) {
        if (res.ok && res.d && res.d.success) {
          otpSentFor = ph;
          $('#lcs-otp-to').textContent = '+91 ' + ph;
          $('#lcs-otp-entry').hidden = false;
          var inp = $('#lcs-otp-input'); inp.value = ''; setTimeout(function () { inp.focus(); }, 60);
          msg((isResend ? 'New code sent' : 'Code sent') + ' by ' + (otpChannel === 'whatsapp' ? 'WhatsApp' : 'SMS') + '.', 'ok');
          startCooldown(res.d.cooldown || 30);
          if (otpChannel === 'sms') startWebOtp();
        } else {
          msg((res.d && res.d.message) || 'Could not send the code. Please try again.', 'warn');
        }
      })
      .catch(function () { msg('Network problem — please check your connection and try again.', 'warn'); })
      .then(refreshStep2);
  }
  function verifyOtp(code) {
    if (verifying) return;
    var ph = otpSentFor || phoneVal();
    verifying = true; refreshStep2(); msg('Verifying…');
    fetch('/api/otp/verify', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: ph, otp: code })
    }).then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { return { ok: r.ok, d: d }; }); })
      .then(function (res) {
        if (res.ok && res.d && res.d.success) {
          stopWebOtp();
          clearInterval(otpCooldownTimer);
          msg('✓ Verified', 'ok');
          try { window.loraCompleteCheckoutOtp(res.d, ph); } catch (e) { console.warn('[checkout-steps] login hand-off', e); }
          var p = $('#chk-customer-phone'); if (p) p.value = ph;
          otpSentFor = '';
          setTimeout(function () { goTo(3); }, 120);
        } else {
          msg((res.d && res.d.message) || 'That code is not correct. Please check the SMS and try again.', 'warn');
          var inp = $('#lcs-otp-input'); inp.value = ''; inp.focus();
        }
      })
      .catch(function () { msg('Network problem — please try again.', 'warn'); })
      .then(function () { verifying = false; refreshStep2(); });
  }
  // Android Chrome reads the SMS automatically (needs "@loramattress.com #123456" as the last SMS line)
  function startWebOtp() {
    stopWebOtp();
    if (!('OTPCredential' in window) || !navigator.credentials || !window.isSecureContext) return;
    var ctrl = new AbortController(); webOtpAbort = ctrl;
    navigator.credentials.get({ otp: { transport: ['sms'] }, signal: ctrl.signal })
      .then(function (otp) {
        if (!otp || !otp.code || webOtpAbort !== ctrl) return;
        webOtpAbort = null;
        var inp = $('#lcs-otp-input'); if (inp) inp.value = otp.code;
        if (window.loraTrack) window.loraTrack('OTPAutoCaptured', {});
        verifyOtp(otp.code);
      }).catch(function () {});
  }
  function stopWebOtp() { if (webOtpAbort) { try { webOtpAbort.abort(); } catch (e) {} webOtpAbort = null; } }

  // ---------------------------------------------------------------- step 3: payment cards
  function buildPaymentCards() {
    var sel = $('#chk-payment-method'); if (!sel) return;
    sel.classList.add('lcs-hide');
    var wrap = el('div', { class: 'lcs-pay', id: 'lcs-pay', role: 'radiogroup', 'aria-label': 'Payment method' });
    wrap.innerHTML =
      '<button type="button" class="lcs-pay-opt" data-val="Pay Online" role="radio">' +
        '<span class="lcs-radio"></span><span class="lcs-pay-txt"><strong>Pay Online</strong>' +
        '<small>UPI · GPay · PhonePe · Cards · NetBanking — instant & secure (Razorpay)</small></span></button>' +
      '<button type="button" class="lcs-pay-opt" data-val="Pay on Delivery (COD)" role="radio">' +
        '<span class="lcs-radio"></span><span class="lcs-pay-txt"><strong>Cash on Delivery</strong>' +
        '<small class="lcs-cod-sub">Pay by cash or UPI when the mattress arrives</small></span></button>';
    sel.parentNode.insertBefore(wrap, sel);
    wrap.querySelectorAll('.lcs-pay-opt').forEach(function (b) {
      b.addEventListener('click', function () {
        if (b.classList.contains('is-disabled')) return;
        sel.value = b.getAttribute('data-val');
        sel.dispatchEvent(new Event('change', { bubbles: true }));
        syncPaymentCards();
      });
    });
    sel.addEventListener('change', syncPaymentCards);
    var cod = $('#opt-pay-cod');
    if (cod) new MutationObserver(syncPaymentCards).observe(cod, { attributes: true, attributeFilter: ['disabled', 'hidden', 'style'] });
    syncPaymentCards();
  }
  function syncPaymentCards() {
    var sel = $('#chk-payment-method'), wrap = $('#lcs-pay'); if (!sel || !wrap) return;
    var cod = $('#opt-pay-cod');
    var codOff = !cod || cod.disabled || cod.hidden || cod.style.display === 'none';
    wrap.querySelectorAll('.lcs-pay-opt').forEach(function (b) {
      var v = b.getAttribute('data-val');
      var isCod = /COD/.test(v);
      var dis = isCod && codOff;
      b.classList.toggle('is-disabled', dis);
      b.setAttribute('aria-disabled', dis ? 'true' : 'false');
      var on = sel.value === v && !dis;
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-checked', on ? 'true' : 'false');
      if (isCod) {
        var sub = b.querySelector('.lcs-cod-sub');
        if (sub) sub.textContent = dis ? 'Not available for this order — please pay online' : 'Pay by cash or UPI when the mattress arrives';
      }
    });
  }

  // ---------------------------------------------------------------- styles
  var CSS = [
    '.lcs .lcs-hide{display:none!important}',
    '.lcs [hidden]{display:none!important}',
    '.lcs-stepper{list-style:none;margin:0 0 .9rem;padding:0;display:flex;gap:.35rem;counter-reset:s}',
    '.lcs-stepper li{flex:1;display:flex;align-items:center;gap:.4rem;padding:.45rem .5rem;border-radius:10px;background:#F6F1EA;color:#A8A29E;font-size:.74rem;font-weight:700;min-width:0}',
    '.lcs-stepper li .lcs-lbl{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '.lcs-stepper .lcs-dot{flex-shrink:0;display:inline-grid;place-items:center;width:20px;height:20px;border-radius:50%;background:#E8DFD5;color:#78716C;font-size:.7rem}',
    '.lcs-stepper li.is-active{background:#FFF1E8;color:#9E461E;box-shadow:inset 0 0 0 1.5px rgba(194,97,54,.45)}',
    '.lcs-stepper li.is-active .lcs-dot{background:#C26136;color:#fff}',
    '.lcs-stepper li.is-done{color:#047857;cursor:pointer}',
    '.lcs-stepper li.is-done .lcs-dot{background:#059669;color:#fff;font-size:0}',
    '.lcs-stepper li.is-done .lcs-dot::after{content:"✓";font-size:.72rem}',
    '.lcs-pane{animation:lcsIn .25s ease}',
    '@keyframes lcsIn{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}',
    '.lcs-bar{position:sticky;bottom:0;z-index:5;display:flex;align-items:center;gap:.75rem;margin:1rem -1px 0;padding:.75rem 0 calc(.75rem + env(safe-area-inset-bottom,0px));background:linear-gradient(180deg,rgba(255,255,255,0) 0,#fff 18%)}',
    '.lcs-bar-total{display:flex;flex-direction:column;line-height:1.1;min-width:0}',
    '.lcs-bar-total small{font-size:.68rem;color:#78716C;text-transform:uppercase;letter-spacing:.05em;font-weight:700}',
    '.lcs-bar-total strong{font-size:1.2rem;color:#1C1917}',
    '.lcs-primary{flex:1;min-height:50px;border:0;border-radius:12px;background:linear-gradient(135deg,#D97746,#C26136 55%,#9E461E);color:#fff;font:inherit;font-size:1rem;font-weight:800;cursor:pointer;box-shadow:0 8px 20px rgba(194,97,54,.3)}',
    '.lcs-primary:disabled{opacity:.6;cursor:wait}',
    '.lcs-back{min-height:50px;padding:0 1rem;border:1.5px solid #E8DFD5;border-radius:12px;background:#fff;color:#44403C;font:inherit;font-weight:700;cursor:pointer}',
    '.lcs-head h4{margin:.2rem 0 .3rem;font-size:1.1rem;color:#1C1917}',
    '.lcs-head p{margin:0 0 1rem;font-size:.86rem;color:#78716C;line-height:1.45}',
    '.lcs-otp{margin-top:.5rem}',
    '.lcs-otp-entry label{display:block;font-size:.85rem;color:#44403C;margin:.4rem 0 .5rem}',
    '#lcs-otp-input{width:100%;box-sizing:border-box;height:58px;border:2px solid #E8DFD5;border-radius:12px;text-align:center;font-size:1.6rem;font-weight:800;letter-spacing:.55em;padding-left:.55em;color:#1C1917;background:#fff}',
    '#lcs-otp-input:focus{outline:none;border-color:#C26136;box-shadow:0 0 0 4px rgba(194,97,54,.15)}',
    '.lcs-otp-row{display:flex;justify-content:space-between;margin-top:.55rem}',
    '.lcs-link{background:none;border:0;padding:.35rem 0;color:#9E461E;font:inherit;font-size:.84rem;font-weight:700;cursor:pointer;text-decoration:underline}',
    '.lcs-link:disabled{color:#A8A29E;text-decoration:none;cursor:default}',
    '.lcs-verified{padding:.75rem .9rem;border-radius:10px;background:#ECFDF5;border:1px solid #A7F3D0;color:#065F46;font-weight:700;font-size:.9rem}',
    '.lcs-msg{margin-top:.6rem;font-size:.84rem;min-height:1.1em}',
    '.lcs-msg.is-ok{color:#047857}',
    '.lcs-msg.is-warn{color:#B45309}',
    '.lcs-recap{margin:0 0 .9rem;border:1px solid #E8DFD5;border-radius:12px;background:#FAF7F2;overflow:hidden}',
    '.lcs-recap-row{display:flex;align-items:center;justify-content:space-between;gap:.5rem;padding:.55rem .8rem;font-size:.84rem;color:#44403C}',
    '.lcs-recap-row+.lcs-recap-row{border-top:1px solid #EFE6DB}',
    '.lcs-recap-row em{font-style:normal;color:#047857;font-weight:700}',
    '.lcs-pay{display:flex;flex-direction:column;gap:.55rem}',
    '.lcs-pay-opt{display:flex;align-items:flex-start;gap:.7rem;width:100%;text-align:left;padding:.85rem .9rem;border:1.5px solid #E8DFD5;border-radius:12px;background:#fff;font:inherit;color:#1C1917;cursor:pointer}',
    '.lcs-pay-opt.is-on{border-color:#C26136;background:#FFF7F1;box-shadow:0 0 0 3px rgba(194,97,54,.12)}',
    '.lcs-pay-opt.is-disabled{opacity:.55;cursor:not-allowed}',
    '.lcs-radio{flex-shrink:0;width:20px;height:20px;margin-top:1px;border-radius:50%;border:2px solid #C9BBAE;box-sizing:border-box}',
    '.lcs-pay-opt.is-on .lcs-radio{border:6px solid #C26136}',
    '.lcs-pay-txt{display:flex;flex-direction:column;gap:.15rem}',
    '.lcs-pay-txt strong{font-size:.95rem}',
    '.lcs-pay-txt small{font-size:.76rem;color:#78716C;line-height:1.35}',
    '.lcs-bar-submit #btn-submit-order{margin-top:0!important;min-height:52px;border-radius:12px!important}',
    /* calmer, roomier fields (16px font stops iPhone zooming in while typing) */
    '.lcs .checkout-input{font-size:16px!important;min-height:48px}',
    '.lcs .checkout-input-block{margin-bottom:.85rem}',
    '.lcs .chk-section{margin-bottom:1.1rem}',
    '.lcs .chk-step-num{display:none!important}',
    '.lcs .chk-section-header{display:flex;align-items:center;gap:.5rem;margin-bottom:.6rem}',
    '.lcs .chk-section-title{color:#1C1917!important;font-size:.98rem!important;font-weight:800!important;text-transform:none!important;letter-spacing:0!important}',
    '.lcs #chk-verified-address-text{color:#44403C!important;opacity:1!important}',
    '.lcs #chk-resolved-city-state{color:#065F46!important;font-weight:800}',
    '@media (max-width:768px){',
    '  .lcs .checkout-grid-2{grid-template-columns:1fr!important;gap:0!important}',
    '  .lcs-stepper li{justify-content:center;padding:.45rem .3rem;font-size:.7rem}',
    '  .lcs-bar{margin-left:-.75rem;margin-right:-.75rem;padding-left:.75rem;padding-right:.75rem}',
    '  #chk-items-list{max-height:none!important}',
    '}'
  ].join('\n');

  function start() {
    // retry briefly in case the checkout markup is injected late
    if (build()) return;
    var n = 0, t = setInterval(function () { if (build() || ++n > 20) clearInterval(t); }, 300);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
