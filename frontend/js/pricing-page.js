// The pricing page's scripts (frontend/pricing.html). A file, not inline, because /pricing is served
// under the dashboard's strict Content-Security-Policy (script-src 'self').

    // Pricing cards and the running sale, moved from the old homepage (its tests follow it to this page).
    fetch('/api/subscription/plans').then(r => r.json()).then(plans => {
      const grid = document.getElementById('pricingGrid');
      const tail = document.getElementById('pricingTail');

      /*
       * The quote-only plan gets its OWN card, and is kept out of the grid.
       *
       * It is a real row in the plans table, and the grid cannot render it: on this deployment it is
       * `name: 'enterprise'`, `display_name: 'Custom'`, `max_devices: -1`, `price_monthly: 0`, and a
       * price of 0 makes the card say "Free" beside the actual Free plan.
       *
       * ⚠️ TWO CONDITIONS, DELIBERATELY. `name === 'enterprise'` is the reserved slot - the schema
       * seeds that row on every new instance, priced ($49.99), so testing the shape alone would put a
       * priced Enterprise card in the grid AND leave the quote card below it: two enterprise cards on
       * every fresh self-hosted install. The shape test is the second condition, because `name` is
       * the one field on the row nothing displays, and renaming it in admin - the natural thing to do
       * when the card already reads "Custom" - would otherwise drop a $0 "Free" card into the grid.
       * Each condition covers the case the other misses; the union is what holds.
       */
      const isQuoteSlot = (p) => p.name === 'enterprise'
        || (p.max_devices === -1 && !(p.price_monthly > 0));
      const publicPlans = plans.filter(p => p.active && !isQuoteSlot(p));
      const quotePlan = plans.find(p => p.active && isQuoteSlot(p));

      /*
       * ⚠️ WHICH CARD IS "MOST POPULAR" IS NAMED, NOT COUNTED.
       *
       * This was `i === 2`, chosen when there were four plans and index 2 was Pro. Two plans were
       * added since (Home, Business), index 2 became STARTER, and the badge moved off Pro silently -
       * nothing about adding a plan tells you a marketing badge is positional. So for some months the
       * page recommended Starter, which was nobody's decision.
       *
       * Pro is the intended one. A plan id, so adding or reordering plans cannot move it again.
       * A deployment with no plan of this id simply shows no badge, which is harmless.
       */
      const FEATURED_PLAN = 'pro';

      /*
       * ⚠️ MONTHLY IS THE DEFAULT CYCLE. Leading with the annual figure is tempting - it is the
       * cheaper effective price and the one the comparison table quotes - but it swaps "$99" for
       * "$989" as the first number a visitor reads. This page converts at about seven signups a day;
       * that is not a number to experiment with as a side effect of a layout change. The toggle puts
       * annual one click away, and the per-screen figure below does the reframing.
       */
      const DEFAULT_CYCLE = 'monthly';
      let cycle = DEFAULT_CYCLE;

      /*
       * A running sale (set by the promotion fetch below through window.__stPricingSetSale, or already
       * waiting in window.__stSale if that fetch answered first). ⚠️ Checkout applies the same sale
       * through a Stripe coupon (routes/stripe.js), so a struck-through price here is what is charged.
       */
      let sale = (typeof window !== 'undefined' && window.__stSale) || null;
      const saleCovers = (p) => !!sale && p.price_monthly > 0
        && (sale.cycles === 'both' || sale.cycles === (cycle === 'annual' ? 'yearly' : 'monthly'))
        && (!sale.plan_ids || !sale.plan_ids.length || sale.plan_ids.includes(p.id));
      const cut = (n) => Math.round(Number(n) * (100 - sale.percent_off)) / 100;
      const saleNote = () => sale.duration === 'forever' ? 'Sale price for as long as you subscribe'
        : sale.duration === 'repeating' ? `Sale price for your first ${Number(sale.duration_in_months)} months`
        : (cycle === 'annual' ? 'Sale price for your first year' : 'Sale price for your first month');

      /*
       * Per-screen cost, computed from the row rather than written down. A flat plan's whole argument
       * is what one screen ends up costing, and that is the number a reader is comparing against the
       * per-screen price they are quoted everywhere else - so do the division for them.
       * Always from the ANNUAL price: it is the plan's real cost over a year either way, so the figure
       * does not jump around when somebody flips the toggle.
       * Only shown where it means something: more than one device, and a yearly price to divide.
       */
      const perScreen = (p) => (p.max_devices > 1 && p.price_yearly > 0)
        ? (p.price_yearly / p.max_devices / 12).toFixed(2)
        : null;
      /*
       * During a sale the card's headline is the sale price but the per-screen figure is the regular
       * annual one, so "$1/mo" for 2 screens next to "$4.13 per screen" read as broken math. A sale that
       * lasts for the whole subscription on the annual price really does change the per-screen cost, so
       * use it; a limited sale shows both: the sale per-screen for the sale period, then the regular one.
       */
      const saleForeverOnYearly = (p) => !!sale && sale.duration === 'forever'
        && (sale.cycles === 'both' || sale.cycles === 'yearly')
        && (!sale.plan_ids || !sale.plan_ids.length || sale.plan_ids.includes(p.id));
      const perScreenLine = (p, onSale) => {
        const ps = perScreen(p);
        if (!ps) return '';
        if (saleForeverOnYearly(p)) {
          return `<div class="per-screen"><strong>$${(cut(p.price_yearly) / p.max_devices / 12).toFixed(2)}</strong> per screen / month at ${p.max_devices} screens, billed annually</div>`;
        }
        if (onSale) {
          // The sale price for the cycle on show, per screen per month, for as long as the sale lasts.
          const yearly = cycle === 'annual' && p.price_yearly > 0;
          const salePs = (yearly ? cut(p.price_yearly) / 12 : cut(p.price_monthly)) / p.max_devices;
          const period = sale.duration === 'forever' ? 'for as long as you subscribe'
            : sale.duration === 'repeating' ? `your first ${Number(sale.duration_in_months)} months`
            : (yearly ? 'your first year' : 'your first month');
          return `<div class="per-screen"><strong>$${salePs.toFixed(2)}</strong> per screen ${yearly ? '/ month ' : ''}${period}, then <strong>$${ps}</strong> per screen / month billed annually (${p.max_devices} screens)</div>`;
        }
        return `<div class="per-screen"><strong>$${ps}</strong> per screen / month at ${p.max_devices} screens, billed annually</div>`;
      };

      const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
      const money = (n) => '$' + Number(n).toLocaleString('en-US', Number(n) % 1 ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : {});
      // Sale prices always carry cents ("$1.00", not "$1"), so a row of cut prices lines up.
      const saleMoney = (n) => '$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

      function planCard(p) {
        const annual = p.price_yearly > 0;
        const save = annual ? Math.round((1 - p.price_yearly / (p.price_monthly * 12)) * 100) : 0;
        let headline, second;
        const onSale = saleCovers(p);
        const featured = p.name === FEATURED_PLAN;
        if (p.price_monthly > 0 && cycle === 'annual' && annual) {
          headline = onSale
            ? `<span class="was">${money(p.price_yearly)}</span>${saleMoney(cut(p.price_yearly))}<span>/year</span>`
            : `${money(p.price_yearly)}<span>/year</span>`;
          second = `${money(p.price_monthly)}/month billed monthly`;
        } else if (p.price_monthly > 0) {
          headline = onSale
            ? `<span class="was">${money(p.price_monthly)}</span>${saleMoney(cut(p.price_monthly))}<span>/mo</span>`
            : `${money(p.price_monthly)}<span>/mo</span>`;
          second = annual ? `or ${money(p.price_yearly)}/year (save ${save}%)` : '&nbsp;';
        } else {
          headline = 'Free<span></span>';
          second = '&nbsp;';
        }
        return `
        <div class="price-card ${featured ? 'featured' : ''}">
          ${onSale ? `<span class="off">&minus;${Number(sale.percent_off)}%</span>` : ''}
          <h3>${esc(p.display_name)}</h3>
          <div class="price">${headline}</div>
          <div class="yearly">${second}</div>
          ${onSale ? `<div class="sale-note">${saleNote()}</div>` : ''}
          ${perScreenLine(p, onSale)}
          <ul>
            <li>${p.max_devices === -1 ? 'Unlimited' : p.max_devices} device${p.max_devices !== 1 ? 's' : ''}</li>
            <li>${p.max_storage_mb === -1 ? 'Unlimited' : p.max_storage_mb >= 1024 ? (p.max_storage_mb / 1024) + ' GB' : p.max_storage_mb + ' MB'} storage</li>
            <li>Remote control & live view</li>
            ${p.remote_url ? '<li>Remote URL streaming</li>' : ''}
            ${p.priority_support ? '<li>Priority support</li>' : ''}
          </ul>
          <a href="/app#/login" data-cta="pricing-${esc(p.name)}" class="btn ${p.price_monthly > 0 ? 'btn-primary' : 'btn-outline'}">${p.price_monthly > 0 ? 'Start Trial' : 'Get Started'}</a>
        </div>
      `;
      }

      // The tail (Enterprise and self-host) is written in the page itself. Only its heading follows the
      // quote-only plan's name, if the admin renamed it.
      if (quotePlan && tail) { const h = tail.querySelector('.quote-card h3'); if (h && String(quotePlan.display_name || '').trim()) h.textContent = quotePlan.display_name; }

      function render() {
        // security-ok(dom-html-sink): planCard escapes the plan's own words (esc(display_name)); every other value is a Number from the plans row or the sale, or fixed text.
        grid.innerHTML = publicPlans.map(planCard).join('');
      }

      // Wire the toggle. Buttons, not links: this changes what is displayed, not where you are.
      const btns = { monthly: document.getElementById('cycleMonthly'), annual: document.getElementById('cycleAnnual') };
      Object.entries(btns).forEach(([which, btn]) => {
        if (!btn) return;
        btn.setAttribute('aria-pressed', String(which === cycle));
        btn.addEventListener('click', () => {
          if (cycle === which) return;
          cycle = which;
          Object.entries(btns).forEach(([k, b]) => b && b.setAttribute('aria-pressed', String(k === cycle)));
          render();
        });
      });

      render();
      if (typeof window !== 'undefined') window.__stPricingSetSale = (s) => { sale = s; render(); };
    });

    /*
     * The running sale: banner + countdown, and the pricing cards via the hook above. Silent on any
     * failure - no sale is the safe default. The countdown uses the SERVER's clock (server_now), so a
     * visitor with a wrong system clock is not shown a sale that has ended, or a timer that lies.
     * When it reaches zero the banner and the sale prices go away together.
     */
    fetch('/api/subscription/promotion')
      .then(r => (r.ok ? r.json() : null))
      .then(res => {
        const promo = res && res.promotion;
        if (!promo) return;
        const skew = promo.server_now ? promo.server_now * 1000 - Date.now() : 0;
        const now = () => Date.now() + skew;
        if (promo.ends_at && promo.ends_at * 1000 <= now()) return;
        window.__stSale = promo;
        if (window.__stPricingSetSale) window.__stPricingSetSale(promo);
        document.getElementById('saleTag').textContent = `${promo.percent_off}% off`;
        document.getElementById('saleHead').textContent = promo.headline;
        document.getElementById('saleBar').hidden = false;
        document.body.classList.add('has-sale');
        if (!promo.ends_at) return;
        const clock = document.getElementById('saleClock');
        const tick = () => {
          const left = Math.max(0, Math.floor((promo.ends_at * 1000 - now()) / 1000));
          if (left === 0) {
            clearInterval(timer);
            document.getElementById('saleBar').hidden = true;
            document.body.classList.remove('has-sale');
            window.__stSale = null;
            if (window.__stPricingSetSale) window.__stPricingSetSale(null);
            return;
          }
          const d = Math.floor(left / 86400), h = Math.floor(left % 86400 / 3600), m = Math.floor(left % 3600 / 60), sec = left % 60;
          const p2 = (n) => String(n).padStart(2, '0');
          clock.textContent = 'Ends in ' + (d ? `${d}d ` : '') + `${p2(h)}:${p2(m)}:${p2(sec)}`;
        };
        const timer = setInterval(tick, 1000);
        tick();
      })
      .catch(() => {});


    // Contact modal: open/close, submit, validation. The buttons carry data-contact="open|close|submit"
    // and one delegated listener below runs them (no inline handlers: script-src-attr is 'none').
    // Still on window, for anything that calls them directly.
    window.openContactModal = function() {
      document.getElementById('contactModal').style.display = 'flex';
      setTimeout(() => document.querySelector('#contactForm input[name="name"]')?.focus(), 50);
    };
    // /#enterprise-contact opens the form straight away, so any page (and any email) can link to it.
    // Not #enterprise: that is the "Built to pass the IT review" section's anchor.
    const openIfAsked = () => { if (location.hash === '#enterprise-contact') window.openContactModal(); };
    window.addEventListener('hashchange', openIfAsked);
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', openIfAsked); else openIfAsked();
    window.closeContactModal = function() {
      document.getElementById('contactModal').style.display = 'none';
      const status = document.getElementById('contactFormStatus');
      status.className = '';
      status.textContent = '';
    };
    window.submitContactForm = async function() {
      const form = document.getElementById('contactForm');
      const status = document.getElementById('contactFormStatus');
      const btn = document.getElementById('contactSubmitBtn');
      status.className = '';
      status.textContent = '';
      const data = Object.fromEntries(new FormData(form).entries());
      const required = ['name', 'email', 'company', 'screens', 'multi_tenant', 'hosting'];
      for (const f of required) {
        if (!data[f] || String(data[f]).trim() === '') {
          status.className = 'contact-status-error';
          status.textContent = 'Please fill all required fields.';
          return;
        }
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)) {
        status.className = 'contact-status-error';
        status.textContent = 'Please enter a valid email address.';
        return;
      }
      btn.disabled = true;
      try {
        const res = await fetch('/api/contact/enterprise', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(data),
        });
        if (res.ok) {
          status.className = 'contact-status-success';
          status.textContent = "Thanks! We'll be in touch within one business day.";
          form.reset();
          setTimeout(() => window.closeContactModal(), 3000);
        } else {
          const err = await res.json().catch(() => ({}));
          status.className = 'contact-status-error';
          status.textContent = err.error || "Sorry, something went wrong. Try emailing dan@bytetinker.net directly.";
        }
      } catch (e) {
        status.className = 'contact-status-error';
        status.textContent = "Network error. Try emailing dan@bytetinker.net directly.";
      } finally {
        btn.disabled = false;
      }
    };
    document.addEventListener('click', (e) => {
      const b = e.target.closest && e.target.closest('[data-contact]');
      if (!b) return;
      const act = b.dataset.contact;
      if (act === 'open') window.openContactModal();
      else if (act === 'close') window.closeContactModal();
      else if (act === 'submit') window.submitContactForm();
    });
    // Close on background click + Escape
    document.getElementById('contactModal').addEventListener('click', e => {
      if (e.target.id === 'contactModal') window.closeContactModal();
    });
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && document.getElementById('contactModal').style.display === 'flex') {
        window.closeContactModal();
      }
    });

    // Remember which button a visitor pressed (data-cta), so a signup can say which one led to it.
    document.addEventListener('click', (e) => {
      const a = e.target.closest && e.target.closest('[data-cta]');
      if (!a) return;
      try { localStorage.setItem('st_signup_src', JSON.stringify({ src: a.dataset.cta, at: Date.now() })); } catch (err) { /* storage blocked */ }
    });
