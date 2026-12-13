import { api } from '../api.js';
import { showToast } from '../components/toast.js';
import { esc, amount } from '../utils.js';
import { t } from '../i18n.js';

/**
 * Whether a plan card offers Monthly / Yearly checkout buttons.
 *
 * The plan being TRIALED is the account's current plan (plan_id === trial_plan) but nothing has
 * been paid for it, so it must stay buyable: hiding the buttons on every "Current" card left a
 * trial user no way to buy the plan they were trying (the card showed "Current" and nothing else,
 * and "Manage subscription" needs a Stripe subscription a trial does not have). A paying account's
 * current plan is changed in the billing portal instead, so only that case hides them.
 * Pure (no DOM, no globals) so a test can run it.
 */
export function offersCheckout(p, subData, { paying, mayManage }) {
  if (!p || !subData || subData.self_hosted) return false;
  // #1095: the server says a plan bought here would cover no screens (billing.pay_refused).
  if (subData.billing && subData.billing.can_pay === false) return false;
  if (!(p.price_monthly > 0)) return false;
  // A choice of organizations (billing.organizations): every one offered has no plan yet, so the
  // buttons buy a new plan for the one picked, whatever the current workspace's organization pays.
  const b = subData.billing;
  if (b && Array.isArray(b.organizations) && b.organizations.length >= 2) return true;
  if (paying && subData.plan && p.id === subData.plan.id) return false;
  return !!(mayManage || !paying);
}

/**
 * The organizations to choose between before a checkout, [{ id, name }], or [] when there is no
 * choice (the server sends a list only for two or more). Pure, for tests.
 */
export function orgChoices(subData) {
  const b = subData && subData.billing;
  if (!b || b.can_pay === false || subData.self_hosted || !Array.isArray(b.organizations)) return [];
  return b.organizations.length >= 2 ? b.organizations : [];
}

/**
 * The line near the plan buttons that says what a plan bought here covers, or '' for none. Not for
 * someone who is refused (they get billing.pay_refused instead) or on a self-hosted server. Pure.
 */
export function coversNote(subData) {
  const b = subData && subData.billing;
  if (!b || b.can_pay === false || subData.self_hosted) return '';
  if (b.plan_covers === 'person') return t('billing.covers.person');
  if (b.plan_covers === 'owned_organizations' && b.owned_organizations >= 2) return t('billing.covers.owned_orgs');
  return '';
}

/** The sentence explaining why checkout is not offered, or '' when it is. Pure, for tests. */
export function payRefusal(subData) {
  const b = subData && subData.billing;
  if (!b || b.can_pay !== false || subData.self_hosted) return '';
  const r = b.pay_refusal || {};
  const owner = r.owner_name || t('billing.pay_refused.its_owner');
  if (r.reason === 'owner_only') return t('billing.pay_refused.owner_only', { owner });
  if (r.reason === 'own_other_org') return t('billing.pay_refused.own_other_org', { owner });
  if (r.reason === 'cannot_add_screens') return t('billing.pay_refused.cannot_add_screens', { owner });
  return r.message || t('billing.pay_refused.owner_only', { owner });
}

export async function render(container) {
  container.innerHTML = `
    <div class="page-header">
      <div>
        <h1>${t('billing.title')}</h1>
        <div class="subtitle">${t('billing.subtitle')}</div>
      </div>
    </div>
    <div id="billingContent"><div class="empty-state"><h3>${t('common.loading')}</h3></div></div>
  `;

  try {
    const [subData, plans, promoRes] = await Promise.all([
      fetch('/api/subscription/me', { headers: { Authorization: `Bearer ${localStorage.getItem('token')}` }}).then(r => r.json()),
      fetch('/api/subscription/plans').then(r => r.json()),
      fetch('/api/subscription/promotion').then(r => (r.ok ? r.json() : {})).catch(() => ({}))
    ]);
    /*
     * A running sale (lib/promotions.js). Shown only where checkout will actually apply it: a
     * customer who already has a subscription is sent to Stripe's billing portal to change plan,
     * and the portal does not take the sale's coupon — so for them the sale price would be a lie.
     */
    const promo = (promoRes && promoRes.promotion) || null;
    // With a choice of organizations every one offered has no plan yet, so checkout applies the sale.
    const saleEligible = promo && !subData.self_hosted && (!subData.subscription?.stripe_subscription_id || orgChoices(subData).length > 0);
    const saleFor = (p, cycle) => saleEligible && p.price_monthly > 0
      && (promo.cycles === 'both' || promo.cycles === cycle)
      && (!promo.plan_ids.length || promo.plan_ids.includes(p.id));
    const cut = (n) => Math.round(Number(n) * (100 - (promo ? promo.percent_off : 0))) / 100;


    const content = document.getElementById('billingContent');
    if (!content) return; // navigated away while the plans were loading

    /*
     * 3.0: which plan to point at. The plan a prompt sent them for (?plan=), else the cheapest paid
     * plan that fits what this account already runs — "you have 6 screens, Starter covers 8" is a
     * reason, "Upgrade" is not. Never on self-hosted, never for someone already paying.
     */
    const params = new URLSearchParams((window.location.hash.split('?')[1]) || '');
    const from = (params.get('from') || 'direct').slice(0, 40);
    const paying = !!subData.subscription?.stripe_subscription_id;
    // Set when limits and payment are the organization's (GET /api/subscription/me `billing`).
    // can_manage: its owner and organization admins; everyone in it may buy a plan.
    const orgBilling = subData.billing && subData.billing.scope === 'org' ? subData.billing : null;
    const mayManage = !orgBilling || orgBilling.can_manage;
    // #1095: why this person is not offered a checkout here, and who to ask (display name only).
    const payRefusedText = payRefusal(subData);
    // Which organization a plan is for, when the person could buy for two or more (none preselected:
    // the current workspace is not a guess at the answer), and what a plan bought here covers.
    const choices = orgChoices(subData);
    const withPlan = choices.length && Array.isArray(subData.billing.organizations_with_plan) ? subData.billing.organizations_with_plan : [];
    const coversText = coversNote(subData);
    // The current organization already pays and this person manages it: the plan buttons still change
    // ITS plan (through the portal) unless another organization is picked. Offered first, and chosen.
    const changeCurrent = choices.length > 0 && paying && mayManage && !!orgBilling;
    // "Already on a plan" names the paying organizations the person cannot buy for. The current one
    // is left out when the "change its plan" radio above already offers it.
    const withPlanShown = changeCurrent ? withPlan.filter((o) => o.id !== orgBilling.organization_id) : withPlan;
    const freePlan = plans.find((p) => p.id === 'free' || p.name === 'free') || null;
    const fits = (p) => (p.max_devices === -1 || p.max_devices >= Math.max(1, subData.usage.devices))
      && (p.max_storage_mb === -1 || p.max_storage_mb > subData.usage.storage_mb);
    let recommendedId = null;
    if (!subData.self_hosted && !paying) {
      const asked = params.get('plan');
      if (asked && plans.some((p) => p.id === asked && p.price_monthly > 0)) recommendedId = asked;
      else {
        const pick = plans.filter((p) => p.price_monthly > 0 && fits(p)).sort((a, b) => a.price_monthly - b.price_monthly)[0];
        if (pick) recommendedId = pick.id;
      }
    }
    if (!subData.self_hosted) api.trackEvent('billing_view', { from, plan: recommendedId || '' });

    // The plan cards (hosted only: a self-hosted server shows a note instead, below).
    const plansSectionHtml = () => `
      <div class="settings-section">
        <h3>${t('billing.available_plans')}</h3>
        ${choices.length ? `
        <fieldset id="billingOrgChoice" style="border:1px solid var(--border);border-radius:var(--radius);padding:12px 16px;margin:0 0 16px">
          <legend style="font-size:13px;font-weight:600;padding:0 6px">${esc(t(changeCurrent ? 'billing.choose_org.label_or_change' : 'billing.choose_org.label'))}</legend>
          ${changeCurrent ? `
          <label style="display:flex;align-items:center;gap:8px;font-size:13px;margin:6px 0;cursor:pointer">
            <input type="radio" name="billingOrg" value="" data-current="1" checked> ${esc(t('billing.choose_org.change_current', { org: orgBilling.organization_name || '' }))}
          </label>` : ''}
          ${changeCurrent ? `<div style="font-size:12px;color:var(--text-muted);margin:8px 0 2px">${esc(t('billing.choose_org.buy_for_other'))}</div>` : ''}
          ${choices.map((o) => `
          <label style="display:flex;align-items:center;gap:8px;font-size:13px;margin:6px 0;cursor:pointer">
            <input type="radio" name="billingOrg" value="${esc(o.id)}"> ${esc(o.name)}
          </label>`).join('')}
          ${withPlanShown.length ? `<div style="font-size:12px;color:var(--text-muted);margin-top:8px">${esc(t('billing.choose_org.with_plan', { orgs: withPlanShown.map((o) => o.name).join(', ') }))}</div>` : ''}
        </fieldset>` : ''}
        ${coversText ? `<p id="billingCovers" style="font-size:13px;color:var(--text-secondary);margin:0 0 12px">${esc(coversText)}</p>` : ''}
        ${saleEligible ? `<div class="billing-sale"><span class="billing-sale-tag">${t('billing.sale_tag', { pct: promo.percent_off })}</span><strong>${esc(promo.headline)}</strong>${promo.ends_at ? `<span class="billing-sale-end">${t('billing.sale_ends', { when: new Date(promo.ends_at * 1000).toLocaleString() })}</span>` : ''}</div>` : ''}
        <div style="display:grid;grid-template-columns:repeat(auto-fill, minmax(240px, 1fr));gap:16px">
          ${plans.map(p => `
            <div id="plan-card-${esc(p.id)}" style="background:var(--bg-secondary);border:${p.id === subData.plan.id ? '2px solid var(--accent)' : p.id === recommendedId ? '2px solid var(--success)' : '1px solid var(--border)'};border-radius:var(--radius-lg);padding:20px;position:relative">
              ${p.id === subData.plan.id ? `<div style="position:absolute;top:-10px;right:12px;background:var(--accent);color:white;padding:2px 10px;border-radius:10px;font-size:11px;font-weight:500">${t('billing.current')}</div>` : ''}
              ${p.id === recommendedId && p.id !== subData.plan.id ? `<div style="position:absolute;top:-10px;right:12px;background:var(--success);color:#06210f;padding:2px 10px;border-radius:10px;font-size:11px;font-weight:600">${t('billing.recommended')}</div>` : ''}
              <div style="font-size:18px;font-weight:700;margin-bottom:4px">${esc(p.display_name)}</div>
              <div style="font-size:24px;font-weight:700;color:var(--accent);margin-bottom:12px">
                ${p.price_monthly > 0
                  ? (saleFor(p, 'monthly')
                    ? `<s class="billing-was">$${amount(p.price_monthly)}</s> $${amount(cut(p.price_monthly))}<span style="font-size:13px;color:var(--text-secondary);font-weight:400">${t('billing.per_month')}</span>`
                    : `$${amount(p.price_monthly)}<span style="font-size:13px;color:var(--text-secondary);font-weight:400">${t('billing.per_month')}</span>`)
                  : t('billing.free')}
              </div>
              ${p.id === recommendedId && p.id !== subData.plan.id ? `<div style="font-size:12px;color:var(--success);margin:-6px 0 8px">${subData.usage.devices > 0 ? t('billing.recommended_why', { n: subData.usage.devices }) : t('billing.recommended_why_new')}</div>` : ''}
              <div style="font-size:13px;color:var(--text-secondary);line-height:2">
                <div>${p.max_devices === -1 ? t('billing.unlimited') : p.max_devices} ${t('billing.devices_lc')}</div>
                <div>${p.max_storage_mb === -1 ? t('billing.unlimited') : (p.max_storage_mb >= 1024 ? (p.max_storage_mb/1024) + ' GB' : p.max_storage_mb + ' MB')} ${t('billing.storage_lc')}</div>
                <div>${p.remote_control ? '&#10003;' : '&#10007;'} ${t('billing.feat.remote_control')}</div>
                <div>${p.remote_url ? '&#10003;' : '&#10007;'} ${t('billing.feat.remote_urls')}</div>
                <div>${p.priority_support ? '&#10003;' : '&#10007;'} ${t('billing.feat.priority_support')}</div>
              </div>
              ${p.price_yearly > 0 ? (saleFor(p, 'yearly')
                ? `<div style="font-size:12px;margin-top:8px">${t('billing.yearly_sale', { was: amount(p.price_yearly), now: amount(cut(p.price_yearly)) })}</div>`
                : `<div style="font-size:11px;color:var(--text-muted);margin-top:8px">${t('billing.yearly_save', { price: amount(p.price_yearly), pct: Math.round((1 - p.price_yearly / (p.price_monthly * 12)) * 100) })}</div>`) : ''}
              ${saleFor(p, 'monthly') || saleFor(p, 'yearly') ? `<div style="font-size:11px;color:var(--text-muted);margin-top:4px">${t(`billing.sale_dur_${promo.duration}`, { n: promo.duration_in_months })}</div>` : ''}
              ${offersCheckout(p, subData, { paying, mayManage }) ? `
                <div style="margin-top:12px;display:flex;gap:6px">
                  <button class="btn btn-primary btn-sm" style="flex:1" data-checkout-plan="${esc(p.id)}" data-checkout-interval="monthly">${t('billing.monthly')}</button>
                  ${p.price_yearly > 0 ? `<button class="btn btn-secondary btn-sm" style="flex:1" data-checkout-plan="${esc(p.id)}" data-checkout-interval="yearly">${t('billing.yearly')}</button>` : ''}
                </div>
              ` : ''}
              ${!subData.self_hosted && p.id === subData.plan.id && subData.subscription?.stripe_subscription_id ? `
                ${mayManage ? `<button class="btn btn-secondary btn-sm" style="width:100%;margin-top:12px" data-manage-subscription>${t('billing.manage_subscription')}</button>` : ''}
              ` : ''}
            </div>
          `).join('')}
        </div>
      </div>`;

    content.innerHTML = `
      <div class="settings-section">
        <h3>${t('billing.current_plan')}</h3>
        ${orgBilling ? `
        <!-- The plan belongs to the organization, not to the person looking at it. -->
        <p id="billingOrgNote" style="font-size:13px;color:var(--text-secondary);margin:0 0 12px">
          ${esc(t('billing.org.belongs', { org: orgBilling.organization_name || '' }))}
          ${orgBilling.can_manage || payRefusedText ? '' : `<br>${esc(paying ? t('billing.org.ask_owner', { owner: orgBilling.owner_name || t('billing.pay_refused.its_owner') }) : t('billing.org.anyone_can_buy'))}`}
        </p>` : ''}
        ${payRefusedText ? `<p id="billingPayRefused" style="font-size:13px;color:var(--text-secondary);margin:0 0 12px">${esc(payRefusedText)}</p>` : ''}
        <div style="display:flex;align-items:center;gap:16px;margin-bottom:16px">
          <div style="font-size:28px;font-weight:700;color:var(--accent)">${esc(subData.plan.display_name)}</div>
          ${subData.self_hosted ? `<span style="background:var(--success-dim);color:var(--success);padding:4px 10px;border-radius:12px;font-size:11px;font-weight:500">${t('billing.self_hosted')}</span>` : ''}
          ${subData.trial?.active ? `<span style="background:var(--warning-dim);color:var(--warning);padding:4px 10px;border-radius:12px;font-size:11px;font-weight:500">${t('billing.trial_days_left', { n: subData.trial.days_left })}</span>` : ''}
        </div>
        ${subData.trial?.active ? `
        <div style="background:var(--bg-secondary);border:1px solid var(--warning);border-radius:var(--radius);padding:12px 16px;margin-bottom:16px;display:flex;align-items:center;gap:12px">
          <span style="font-size:20px">&#9201;</span>
          <div>
            <div style="font-size:13px;font-weight:500">${t('billing.trial_ends', { plan: (subData.trial.plan?.charAt(0).toUpperCase() + subData.trial.plan?.slice(1)) || '', n: subData.trial.days_left })}</div>
            <div style="font-size:12px;color:var(--text-muted)">${t('billing.trial_after', { n: freePlan ? freePlan.max_devices : 1 })}</div>
          </div>
        </div>
        <!-- 3.0: what the end of a trial actually means, before it happens. -->
        <div class="billing-keep-lose">
          <div>
            <h4>${t('billing.keep.title')}</h4>
            <ul>
              <li>${t('billing.keep.content')}</li>
              <li>${t('billing.keep.screens', { n: freePlan ? freePlan.max_devices : 1 })}</li>
              <li>${t('billing.keep.account')}</li>
            </ul>
          </div>
          <div>
            <h4>${t('billing.lose.title')}</h4>
            <ul>
              <li>${t('billing.lose.screens', { n: freePlan ? freePlan.max_devices : 1 })}</li>
              ${freePlan && !freePlan.remote_url ? `<li>${t('billing.lose.remote_url')}</li>` : ''}
              ${freePlan && !freePlan.remote_control ? `<li>${t('billing.lose.remote_control')}</li>` : ''}
              ${freePlan && freePlan.max_storage_mb !== -1 ? `<li>${t('billing.lose.storage', { size: freePlan.max_storage_mb >= 1024 ? (freePlan.max_storage_mb / 1024) + ' GB' : freePlan.max_storage_mb + ' MB' })}</li>` : ''}
            </ul>
          </div>
        </div>
        ` : ''}
        ${(!subData.trial?.active && subData.trial?.expired_at && subData.plan.name === 'free') ? `
        <div style="background:var(--bg-secondary);border:1px solid var(--warning);border-radius:var(--radius);padding:12px 16px;margin-bottom:16px;display:flex;align-items:center;gap:12px">
          <span style="font-size:20px">&#9201;</span>
          <div>
            <div style="font-size:13px;font-weight:500">${t('billing.trial_ended', { plan: (subData.trial.plan?.charAt(0).toUpperCase() + subData.trial.plan?.slice(1)) || '', date: esc(new Date(subData.trial.expired_at).toLocaleDateString()) })}</div>
            <div style="font-size:12px;color:var(--text-muted)">${t('billing.trial_ended_after', { n: subData.plan.max_devices })}</div>
          </div>
        </div>
        ` : ''}
        <div class="info-grid" style="margin-bottom:0">
          <div class="info-card">
            <div class="info-card-label">${t('billing.devices')}</div>
            <div class="info-card-value">${subData.usage.devices} <span style="font-size:14px;color:var(--text-secondary)">/ ${subData.plan.max_devices === -1 ? t('billing.unlimited') : subData.plan.max_devices}</span></div>
            ${subData.plan.max_devices > 0 ? `
            <div class="progress-bar">
              <div class="progress-bar-fill ${subData.usage.devices / subData.plan.max_devices > 0.8 ? 'warning' : 'success'}"
                   style="width:${Math.min(100, (subData.usage.devices / subData.plan.max_devices) * 100)}%"></div>
            </div>` : ''}
          </div>
          <div class="info-card">
            <div class="info-card-label">${t('billing.storage')}</div>
            <div class="info-card-value small">${subData.usage.storage_mb} MB <span style="color:var(--text-secondary)">/ ${subData.plan.max_storage_mb === -1 ? t('billing.unlimited') : subData.plan.max_storage_mb + ' MB'}</span></div>
            ${subData.plan.max_storage_mb > 0 ? `
            <div class="progress-bar">
              <div class="progress-bar-fill ${subData.usage.storage_mb / subData.plan.max_storage_mb > 0.8 ? 'warning' : 'success'}"
                   style="width:${Math.min(100, (subData.usage.storage_mb / subData.plan.max_storage_mb) * 100)}%"></div>
            </div>` : ''}
          </div>
          <div class="info-card">
            <div class="info-card-label">${t('billing.features')}</div>
            <div style="font-size:13px;margin-top:4px">
              ${subData.plan.remote_control ? `<div style="color:var(--success)">&#10003; ${t('billing.feat.remote_control')}</div>` : `<div style="color:var(--text-muted)">&#10007; ${t('billing.feat.remote_control')}</div>`}
              ${subData.plan.remote_url ? `<div style="color:var(--success)">&#10003; ${t('billing.feat.remote_urls')}</div>` : `<div style="color:var(--text-muted)">&#10007; ${t('billing.feat.remote_urls')}</div>`}
              ${subData.self_hosted ? '' : subData.plan.priority_support ? `<div style="color:var(--success)">&#10003; ${t('billing.feat.priority_support')}</div>` : `<div style="color:var(--text-muted)">&#10007; ${t('billing.feat.priority_support')}</div>`}
            </div>
          </div>
        </div>
      </div>

      ${subData.self_hosted ? `<div class="settings-section" id="billingSelfHostedNote"><p style="color:var(--text-muted);font-size:13px;margin:0">${t('billing.self_hosted_note')}</p></div>` : plansSectionHtml()}
    `;

    window._checkout = async (planId, interval) => {
      let organizationId;
      if (choices.length) {
        const picked = document.querySelector('#billingOrgChoice input[name="billingOrg"]:checked');
        if (!picked || (!picked.value && !picked.dataset.current)) {
          showToast(t('billing.choose_org.required'), 'error');
          document.getElementById('billingOrgChoice')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
          return;
        }
        organizationId = picked.value || undefined;   // '' = change the current organization's plan
      }
      try {
        const res = await fetch('/api/stripe/checkout', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}` },
          body: JSON.stringify({ plan_id: planId, interval, from, ...(organizationId ? { organization_id: organizationId } : {}) })
        });
        const data = await res.json();
        if (data.code === 'CHOOSE_ORGANIZATION') {
          // What this page knew was stale (a new organization since it loaded): load it again, with
          // the choice on it.
          showToast(t('billing.choose_org.required'), 'info');
          render(container);
          return;
        }
        if (data.error) { showToast(data.error, 'error'); return; }
        if (data.url) window.location.href = data.url;
      } catch (err) {
        showToast(t('billing.toast.checkout_failed', { error: err.message }), 'error');
      }
    };

    window._manageSubscription = async () => {
      try {
        const res = await fetch('/api/stripe/portal', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}` },
        });
        const data = await res.json();
        if (data.error) { showToast(data.error, 'error'); return; }
        if (data.url) window.location.href = data.url;
      } catch (err) {
        showToast(t('billing.toast.portal_failed', { error: err.message }), 'error');
      }
    };
    content.querySelectorAll('[data-checkout-plan]').forEach((b) => b.addEventListener('click', () => window._checkout(b.dataset.checkoutPlan, b.dataset.checkoutInterval)));
    content.querySelectorAll('[data-manage-subscription]').forEach((b) => b.addEventListener('click', () => window._manageSubscription()));

    if (window.location.hash.includes('payment=success')) {
      showToast(t('billing.toast.payment_success'), 'success');
      window.location.hash = '#/billing';
    } else if (window.location.hash.includes('payment=cancelled')) {
      // 3.0: Stripe sends people back here when they close checkout. Say plainly nothing happened.
      showToast(t('billing.toast.payment_cancelled'), 'info');
    }
    if (recommendedId && params.get('plan')) {
      document.getElementById(`plan-card-${recommendedId}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }

  } catch (err) {
    const host = document.getElementById('billingContent');
    if (host) host.innerHTML = `<div class="empty-state"><h3>${t('billing.failed_to_load')}</h3><p>${esc(err.message)}</p></div>`;
  }
}

export function cleanup() {}
