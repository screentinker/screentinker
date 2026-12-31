import { showToast } from '../components/toast.js';
import { loginFormState } from '../lib/login-form-state.js';
import { t } from '../i18n.js';
import { esc, inManagerApp } from '../utils.js';
import { applyAccent } from '../branding.js';
import { emailChangeToast } from '../components/email-change.js';
import { passkeyBind, passkeyProof } from '../lib/browser-key.js';
import { passkeysUsableHere, conditionalMediationAvailable, getPasskey, isUserCancel } from '../lib/passkeys.js';


/*
 * A recognisable mark for the providers people expect to see, and an honest generic one for
 * everything else. Inline SVG rather than a remote image: an <img> to a provider CDN would put a
 * third-party origin back into the CSP, which is precisely what moving the flow server-side removed.
 */
const PROVIDER_ICONS = {
  google: `<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z" fill="#4285F4"/>
    <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853"/>
    <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05"/>
    <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335"/>
  </svg>`,
  microsoft: `<svg width="18" height="18" viewBox="0 0 21 21" aria-hidden="true">
    <rect x="1" y="1" width="9" height="9" fill="#f25022"/>
    <rect x="11" y="1" width="9" height="9" fill="#7fba00"/>
    <rect x="1" y="11" width="9" height="9" fill="#00a4ef"/>
    <rect x="11" y="11" width="9" height="9" fill="#ffb900"/>
  </svg>`,
};

const GENERIC_ICON = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
  <rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>
</svg>`;

const providerIcon = (slug) => PROVIDER_ICONS[slug] || GENERIC_ICON;

// 3.0: the passkey mark (a key), drawn inline for the same reason as the provider icons.
// #950: the generic single sign-on button: a building, no provider's mark.
const GENERIC_SSO_ICON = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="4" y="3" width="16" height="18" rx="1"/><path d="M9 7h1M14 7h1M9 11h1M14 11h1M9 15h1M14 15h1M11 21v-3h2v3"/></svg>`;
const PASSKEY_ICON = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
  <circle cx="8" cy="15" r="4"/><path d="M10.85 12.15 19 4"/><path d="m18 5 2 2"/><path d="m15 8 2 2"/>
</svg>`;

let authConfig = null;

async function loadAuthConfig() {
  if (authConfig) return authConfig;
  const res = await fetch('/api/auth/config');
  authConfig = await res.json();
  return authConfig;
}

// #15: resolve instance/default branding for the (pre-login) login page.
// Public endpoint: custom-domain match -> platform default -> ScreenTinker.
async function loadLoginBranding() {
  try {
    const res = await fetch('/api/branding?domain=' + encodeURIComponent(location.hostname));
    if (!res.ok) return {};
    return await res.json();
  } catch { return {}; }
}

function brandEsc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
}

// Apply document-level branding (colors, favicon, title, custom CSS) for login.
function applyLoginBrandingDoc(b) {
  const root = document.documentElement;
  applyAccent(root, b.primary_color);
  // The default colour is no choice (branding.js skips it too): the theme's own background stays.
  if (b.bg_color && String(b.bg_color).trim().toLowerCase() !== '#111827') root.style.setProperty('--bg-primary', b.bg_color);
  if (b.brand_name) document.title = b.brand_name;
  if (b.favicon_url) {
    document.querySelectorAll('link[rel="icon"], link[rel="apple-touch-icon"]').forEach(l => l.setAttribute('href', b.favicon_url));
  }
  if (b.custom_css) {
    let style = document.getElementById('wl-custom-css');
    if (!style) { style = document.createElement('style'); style.id = 'wl-custom-css'; document.head.appendChild(style); }
    style.textContent = b.custom_css;
  }
}

export async function render(container) {
  const [config, branding] = await Promise.all([loadAuthConfig(), loadLoginBranding()]);
  const isSetup = config.needsSetup;
  // registration_enabled may be absent on older servers — treat as enabled for back-compat
  const canRegister = config.registration_enabled !== false;
  // 3.0: only where the browser can actually complete it — see lib/passkeys.js passkeysUsableHere.
  const passkeyUsable = !isSetup && passkeysUsableHere(config.passkeys, { inApp: inManagerApp() });

  applyLoginBrandingDoc(branding);
  const brandName = branding.brand_name || 'ScreenTinker';
  // Branded logo if set, else the default ScreenTinker glyph.
  const logoHtml = branding.logo_url
    ? `<img src="${brandEsc(branding.logo_url)}" alt="${brandEsc(brandName)}" style="max-height:48px;max-width:200px;margin:0 auto 12px;display:block">`
    : `<svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" stroke-width="2" style="margin:0 auto 12px">
            <rect x="2" y="3" width="20" height="14" rx="2" ry="2"/>
            <line x1="8" y1="21" x2="16" y2="21"/>
            <line x1="12" y1="17" x2="12" y2="21"/>
          </svg>`;

  container.innerHTML = `
    <div style="display:flex;align-items:center;justify-content:center;min-height:100vh;padding:16px">
      <div style="width:400px;max-width:100%">
        <div style="text-align:center;margin-bottom:32px">
          ${logoHtml}
          <h1 style="font-size:24px;font-weight:700;color:var(--accent)">${brandEsc(brandName)}</h1>
          <p style="color:var(--text-secondary);font-size:13px;margin-top:4px">
            ${isSetup ? t('auth.subtitle_setup') : t('auth.subtitle_signin')}
          </p>
          ${!isSetup && canRegister && config.trial_offered !== false && !inManagerApp() ? `<p style="color:var(--warning);font-size:12px;margin-top:8px">${t('auth.trial_notice')}</p>` : ''}
        </div>

        <div style="background:var(--bg-card);border:1px solid var(--border);border-radius:var(--radius-lg);padding:24px">
          <!-- QA pass 3 (journey-f1): opened from an invite link, say who invited them to what. -->
          <div id="inviteWelcome" hidden style="background:var(--bg-secondary);border:1px solid var(--accent);border-radius:var(--radius);padding:12px;margin-bottom:16px;font-size:13px"></div>
          <!-- Local Auth Form -->
          <div id="localAuthForm">
            <div class="form-group">
              <label>${t('auth.email')}</label>
              <input type="email" id="loginEmail" class="input" placeholder="${t('auth.placeholder_email')}" autocomplete="${passkeyUsable ? 'email webauthn' : 'email'}">
            </div>
            <div class="form-group">
              <label id="loginPasswordLabel" for="loginPassword">${t('auth.password')}</label>
              <input type="password" id="loginPassword" class="input" placeholder="${t('auth.placeholder_password')}" autocomplete="current-password">
            <!-- Filled in only when the typed email belongs to an organization that has configured
                 its own identity provider. A customer's IdP is never listed to everyone: the button
                 appears for the people it belongs to and nobody else, which also keeps the customer
                 list off the login page.

                 ⚠️ BELOW the input, inside the same group. Above it, the button sat between the
                 "Password" label and its field — so the label described the SSO button and the
                 password box had none at all. It has to stay INSIDE the group, because hiding the
                 group is how the password is hidden and the button must survive that... which is
                 exactly why setPasswordVisible() hides the FIELD, never the container. -->
            <div id="orgSsoSlot" style="display:none;margin-top:12px"></div>
            </div>
            ${isSetup ? `
            <div class="form-group">
              <label>${t('auth.name')}</label>
              <input type="text" id="loginName" class="input" placeholder="${t('auth.placeholder_name')}">
            </div>
            ` : ''}
            ${isSetup && config.setup_code_required ? `
            <!-- A fresh self-hosted server: the first account needs the one-time code the server
                 printed in its log (server/lib/setup-code.js). -->
            <div class="form-group">
              <label for="setupCode">${esc(t('auth.setup_code_label'))}</label>
              <input type="text" id="setupCode" class="input" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="40" placeholder="XXXX-XXXX-XXXX" style="letter-spacing:2px;font-family:monospace">
              <p style="color:var(--text-muted);font-size:12px;margin-top:6px">${esc(t('auth.setup_code_hint'))}</p>
              <p style="color:var(--text-muted);font-size:12px;margin-top:4px;overflow-wrap:anywhere">${SETUP_LOG_COMMANDS.map((c) => `<code>${esc(c)}</code>`).join(' &middot; ')}</p>
            </div>
            ` : ''}
            <button class="btn btn-primary" id="loginBtn" style="width:100%;justify-content:center;padding:10px">
              ${isSetup ? t('auth.create_admin_account') : t('auth.sign_in')}
            </button>
            ${passkeyUsable ? `
            <!-- 3.0: no address needed - the browser asks which passkey, and the passkey names the account. -->
            <button type="button" class="btn btn-secondary" id="passkeyLoginBtn" style="width:100%;justify-content:center;padding:10px;margin-top:8px;gap:8px">
              ${PASSKEY_ICON} ${esc(t('passkey.signin'))}
            </button>
            ` : ''}
            ${/* #1327: no link to a reset email this server cannot send. An older server does not say: keep the link. */ ''}
            ${!isSetup && config.password_reset_email !== false ? `
            <p style="text-align:center;margin-top:10px">
              <a href="#" id="forgotLink" style="color:var(--text-secondary);font-size:12px;text-decoration:none">${t('auth.forgot_password')}</a>
            </p>
            ` : ''}
            ${!isSetup && canRegister ? `
            <button class="btn btn-secondary" id="showRegisterBtn" style="width:100%;justify-content:center;padding:10px;margin-top:8px">
              ${t('auth.create_account')}
            </button>
            ` : ''}
          </div>

          <!-- Register form (hidden by default) -->
          <div id="registerForm" style="display:none">
            <div class="form-group">
              <label>${t('auth.name')}</label>
              <input type="text" id="regName" class="input" placeholder="${t('auth.placeholder_name')}">
            </div>
            <div class="form-group">
              <label>${t('auth.email')}</label>
              <input type="email" id="regEmail" class="input" placeholder="${t('auth.placeholder_email')}">
            </div>
            <div class="form-group">
              <label>${t('auth.password')}</label>
              <input type="password" id="regPassword" class="input" placeholder="${t('auth.placeholder_register_password')}">
            </div>
            <button class="btn btn-primary" id="registerBtn" style="width:100%;justify-content:center;padding:10px">
              ${t('auth.create_account')}
            </button>
            <button class="btn btn-secondary" id="showLoginBtn" style="width:100%;justify-content:center;padding:10px;margin-top:8px">
              ${t('auth.back_to_signin')}
            </button>
          </div>

          <!-- TOTP 2FA challenge (hidden until /login returns mfa_required) -->
          <div id="mfaForm" style="display:none">
            <h2 style="font-size:16px;font-weight:600;margin-bottom:6px">${t('auth.mfa_title')}</h2>
            <p style="color:var(--text-secondary);font-size:13px;margin-bottom:14px">${t('auth.mfa_prompt')}</p>
            <div class="form-group">
              <label>${t('auth.mfa_code_label')}</label>
              <input type="text" id="mfaCode" class="input" autocomplete="one-time-code" autocapitalize="characters" spellcheck="false"
                     placeholder="123456" maxlength="40" style="letter-spacing:6px;text-align:center;font-family:monospace;font-size:18px">
            </div>
            <button class="btn btn-primary" id="mfaVerifyBtn" style="width:100%;justify-content:center;padding:10px">${t('auth.mfa_verify')}</button>
            <!-- 3.0: shown by showMfaChallenge() when the account has a passkey and this page can use it. -->
            <button type="button" class="btn btn-secondary" id="mfaPasskeyBtn" style="display:none;width:100%;justify-content:center;padding:10px;margin-top:8px;gap:8px">${PASSKEY_ICON} ${esc(t('passkey.mfa_use'))}</button>
            <button class="btn btn-secondary" id="mfaBackBtn" style="width:100%;justify-content:center;padding:10px;margin-top:8px">${t('auth.back_to_signin')}</button>
            <p style="color:var(--text-muted);font-size:11px;text-align:center;margin-top:12px">${t('auth.mfa_recovery_hint')}</p>
          </div>

          <!-- Email-verification notice (hidden until a verification_required response) -->
          <div id="verifyNotice" style="display:none;text-align:center">
            <div style="font-size:42px;line-height:1;margin-bottom:10px">✉️</div>
            <h2 style="font-size:18px;font-weight:600;margin-bottom:8px">${t('auth.verify_title')}</h2>
            <p style="color:var(--text-secondary);font-size:13px;margin-bottom:6px">${t('auth.verify_body')}</p>
            <p style="font-weight:600;font-size:14px;margin-bottom:16px"><span id="verifyEmail"></span></p>
            <button class="btn btn-secondary" id="verifyResendBtn" style="width:100%;justify-content:center;padding:10px">${t('auth.verify_resend')}</button>
            <button class="btn btn-secondary" id="verifyBackBtn" style="width:100%;justify-content:center;padding:10px;margin-top:8px">${t('auth.back_to_signin')}</button>
          </div>

          <div id="ssoBlock">
          ${((config.providers || []).length || (config.org_sso && !isSetup)) ? `
          <div id="ssoDivider" style="display:flex;align-items:center;gap:12px;margin:20px 0">
            <hr style="flex:1;border-color:var(--border)">
            <span style="color:var(--text-muted);font-size:12px">${t('auth.divider_or')}</span>
            <hr style="flex:1;border-color:var(--border)">
          </div>
          ` : ''}

          <!-- One button per configured provider, and each is a plain LINK to a server endpoint.
               There is no provider SDK on this page: the browser never speaks to the identity
               provider directly, so nothing here needs a client id and the CSP needs no
               third-party script origin. Google and Microsoft are ordinary entries in this list.
               The icon is chosen by slug where we have one and falls back to a generic mark, so a
               self-hoster's Keycloak or Authentik still gets a real-looking button. -->
          <!-- Wrapped so the whole set can be hidden at once: an organization that REQUIRES its own
               identity provider must not be shown the operator's, which are not domain-confined. -->
          <div id="instanceProviders">
          ${(config.providers || []).map((p) => `
          <a class="btn btn-secondary" href="/api/auth/oidc/${encodeURIComponent(p.slug)}/start"
             id="sso-${esc(p.slug)}"
             style="width:100%;justify-content:center;padding:10px;gap:8px;margin-top:8px;text-decoration:none">
            ${providerIcon(p.slug)}
            ${esc(t('auth.signin_with', { provider: p.name }))}
          </a>
          `).join('')}
          </div>
          <!-- #950: a generic way IN to an organization's own single sign-on. Its provider only
               appears after a work email is known, which people did not discover on their own. This
               button never names a provider or a customer: it asks for the work email and goes
               through the same rate-limited lookup as "Next" (lookupOrgSso / orgSsoStart below). -->
          ${(config.org_sso && !isSetup) ? `
          <button type="button" class="btn btn-secondary" id="genericSsoBtn"
             style="width:100%;justify-content:center;padding:10px;gap:8px;margin-top:8px">
            ${GENERIC_SSO_ICON}
            ${esc(t('auth.signin_generic_sso'))}
          </button>` : ''}
          </div>
        </div>

        <!-- Support Access (collapsible) -->
        <details id="supportDetails" style="margin-top:16px">
          <summary style="font-size:11px;color:var(--text-muted);cursor:pointer;text-align:center">${t('auth.support_access')}</summary>
          <div style="margin-top:8px">
            <input type="text" id="supportToken" class="input" placeholder="${t('auth.support_token_placeholder')}" style="font-family:monospace">
            <button class="btn btn-secondary" id="supportLoginBtn" style="width:100%;justify-content:center;padding:8px;margin-top:6px;font-size:12px">${t('auth.support_authenticate')}</button>
          </div>
        </details>

        <div id="forgotForm" style="display:none">
          <div class="form-group">
            <label>${t('auth.email')}</label>
            <input type="email" id="forgotEmail" class="input" placeholder="${t('auth.placeholder_email')}" autocomplete="email">
          </div>
          <button class="btn btn-primary" id="forgotSendBtn" style="width:100%;justify-content:center;padding:10px">${t('auth.forgot_send')}</button>
          <button class="btn btn-secondary" id="forgotBackBtn" style="width:100%;justify-content:center;padding:10px;margin-top:8px">${t('auth.back_to_signin')}</button>
          <p id="forgotNotice" style="color:var(--text-secondary);font-size:12px;text-align:center;margin-top:12px;display:none">${t('auth.forgot_sent')}</p>
        </div>
        <div id="resetForm" style="display:none">
          <div class="form-group">
            <label>${t('auth.new_password')}</label>
            <input type="password" id="resetPassword" class="input" placeholder="${t('auth.placeholder_register_password')}" autocomplete="new-password">
          </div>
          <button class="btn btn-primary" id="resetSubmitBtn" style="width:100%;justify-content:center;padding:10px">${t('auth.reset_submit')}</button>
          <button class="btn btn-secondary" id="resetBackBtn" style="width:100%;justify-content:center;padding:10px;margin-top:8px">${t('auth.back_to_signin')}</button>
        </div>
        <p id="loginError" style="color:var(--danger);font-size:12px;text-align:center;margin-top:12px;display:none"></p>
        <p style="text-align:center;margin-top:16px;font-size:11px;color:var(--text-muted)">
          <a href="/legal/terms.html" target="_blank" style="color:var(--text-muted);text-decoration:underline">${t('auth.terms')}</a>
          &nbsp;&middot;&nbsp;
          <a href="/legal/privacy.html" target="_blank" style="color:var(--text-muted);text-decoration:underline">${t('auth.privacy')}</a>
        </p>
      </div>
    </div>
  `;

  setupHandlers(container, config, isSetup, passkeyUsable);
}

// Where a self-hoster finds the first-run setup code: the unit the setup scripts install, the one
// the README's manual install names, and Docker. Commands, not prose, so they are not translated.
const SETUP_LOG_COMMANDS = ['journalctl -u screentinker-server', 'journalctl -u screentinker', 'docker compose logs screentinker'];

function setupHandlers(container, config, isSetup, passkeyUsable = false) {
  const showError = (msg) => {
    const el = document.getElementById('loginError');
    el.textContent = msg;
    el.style.display = 'block';
  };

  // Outcome of clicking the email-verification link (server GET /verify-email redirects here).
  const hashQuery = new URLSearchParams((location.hash.split('?')[1]) || '');
  if (hashQuery.get('verified') === '1') showToast(t('auth.verify_ok'), 'success');
  else if (hashQuery.get('verify_error') === '1') showToast(t('auth.verify_failed'), 'error');
  emailChangeToast(location.hash); // #965: the email-change link's outcome

  // Support token login
  document.getElementById('supportLoginBtn')?.addEventListener('click', async () => {
    const token = document.getElementById('supportToken')?.value.trim();
    if (!token) { showError(t('auth.error_paste_support_token')); return; }
    try {
      const res = await fetch('/api/auth/support', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token })
      });
      const data = await res.json();
      if (!res.ok) { showError(data.error); return; }
      onAuthSuccess(data);
    } catch (err) { showError(t('auth.error_support_failed')); }
  });

  // Local login/register
  if (isSetup) {
    document.getElementById('loginBtn')?.addEventListener('click', () => doRegister(true));
    /*
     * First-run setup through single sign-on: the setup code is checked BEFORE the trip to the
     * identity provider (POST /api/auth/setup/verify leaves a short-lived signed cookie that the
     * account creation at the end of it requires). Capture phase, so it runs before the default
     * navigation and before the Manager app hand-off.
     */
    if (config.setup_code_required && !container.dataset.setupSsoBound) {
      container.dataset.setupSsoBound = '1';
      container.addEventListener('click', async (e) => {
        const a = e.target.closest && e.target.closest('a[href^="/api/auth/oidc/"], a[href^="/api/auth/saml/"]');
        if (!a) return;
        e.preventDefault();
        e.stopImmediatePropagation(); // the Manager app hand-off below listens on the same element
        const code = (setupCodeField().setup_code || '');
        if (!code) { showError(t('auth.setup_code_needed')); document.getElementById('setupCode')?.focus(); return; }
        try {
          const res = await fetch('/api/auth/setup/verify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ setup_code: code }) });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) { showError(data.error || t('auth.setup_code_needed')); return; }
          startSso(a.getAttribute('href'));
        } catch { showError(t('auth.error_registration_failed')); }
      }, true);
    }
  } else {
    /*
     * Identifier-first. The button is "Next" until an address has been submitted: we ask the server
     * what that address uses BEFORE offering a credential, so an SSO-only user is never shown a
     * password box that is going to be refused, and the org lookup has somewhere to happen.
     */
    document.getElementById('loginBtn')?.addEventListener('click', async () => {
      if (identified && !ssoOnlyDomain) return doLogin();
      await identify();
      /*
       * ⚠️ A FORM THAT ALREADY CARRIES A PASSWORD HAS SAID EVERYTHING THE LOGIN NEEDS.
       *
       * Identifier-first means one press advances the step rather than signing in. That is right
       * for someone typing, and wrong for everything that fills both boxes before pressing
       * anything: a password manager's autofill, and any test harness doing the universal
       * fill-email, fill-password, submit. Those press once, no request is sent, no message is
       * shown, and the only thing they can conclude is that the login failed. So once the address
       * has been identified, a password that is already there is submitted on the same press.
       */
      if (identified && !ssoOnlyDomain && document.getElementById('loginPassword')?.value) return doLogin();
    });
    document.getElementById('showRegisterBtn')?.addEventListener('click', () => {
      document.getElementById('localAuthForm').style.display = 'none';
      document.getElementById('registerForm').style.display = 'block';
    });
    document.getElementById('showLoginBtn')?.addEventListener('click', () => {
      document.getElementById('localAuthForm').style.display = 'block';
      document.getElementById('registerForm').style.display = 'none';
    });
    document.getElementById('registerBtn')?.addEventListener('click', () => doRegister(false));
  }

  if (!isSetup) showInviteWelcome();

  // Enter key on password field
  document.getElementById('loginPassword')?.addEventListener('keydown', async (e) => {
    if (e.key !== 'Enter') return;
    if (isSetup) return doRegister(true);
    /*
     * ⚠️ NEVER SUBMIT A PASSWORD BOX THAT IS HIDDEN. Its value belongs to whichever address was in
     * the form BEFORE this one — the box is hidden by the address listener below and keeps what it
     * held — so sending it is a guaranteed 401 on credentials the operator believes are correct.
     * Worse, that 401 counts toward the per-account lockout (10 failures, 15 minutes), whose
     * response is deliberately identical to a wrong password. Identify first, as the button does.
     */
    if (identified && !ssoOnlyDomain) return doLogin();
    await identify();
    if (identified && !ssoOnlyDomain && document.getElementById('loginPassword')?.value) return doLogin();
  });

  /*
   * Enter in the EMAIL field advances rather than submitting. During first-run setup both fields
   * are needed at once, so identifier-first is skipped entirely there.
   */
  document.getElementById('loginEmail')?.addEventListener('keydown', async (e) => {
    if (e.key !== 'Enter') return;
    if (isSetup) return doRegister(true);
    if (identified && !ssoOnlyDomain) return doLogin();
    await identify();
    if (identified && !ssoOnlyDomain && document.getElementById('loginPassword')?.value) return doLogin();
  });

  /*
   * Editing the address after identifying returns to the identifier step. Someone who mistypes
   * their domain must get a fresh answer rather than keep the previous domain's one.
   */
  document.getElementById('loginEmail')?.addEventListener('input', () => {
    // Nothing to step back to during first-run setup - there is no identifier step. This used to
    // fire on the first keystroke and hide the password field the operator was about to fill in.
    if (isSetup) return;
    if (!identified) return;
    identified = false;
    /*
     * ⚠️ AND DROP THE PASSWORD, which was entered for the address that is being edited away.
     * applyFormState only hides the box, so it used to keep that value out of sight and submit it
     * against the NEW address on the next press — a 401 nobody could explain from the screen,
     * because the box you would check is hidden. A password manager makes this the common case: it
     * cannot match an account on an identifier-first form, so it fills the one password it has for
     * this site, and typing a different address on top leaves that password behind.
     */
    const pw = document.getElementById('loginPassword');
    if (pw) pw.value = '';
    applyFormState();
  });

  /*
   * Ask what this address uses, then show the right thing. The lookup itself sets ssoOnlyDomain via
   * setPasswordVisible(), so this only has to decide that we now know who is signing in.
   */
  async function identify() {
    const email = document.getElementById('loginEmail').value.trim();
    if (!email || !email.includes('@')) { showError(t('auth.error_email_required')); return; }
    try { await lookupOrgSso(email); } catch { /* lookup failures fall through to the password box */ }
    identified = true;
    applyFormState();
    if (!ssoOnlyDomain) document.getElementById('loginPassword')?.focus();
  }

  async function doLogin() {
    const email = document.getElementById('loginEmail').value.trim();
    const password = document.getElementById('loginPassword').value;
    if (!email || !password) { showError(t('auth.error_email_password_required')); return; }
    if (ldapDomain) return doLdapLogin(email, password);

    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password })
      });
      const data = await res.json();
      /*
       * The organization requires its identity provider, so this is not a credential failure and
       * must not read like one — "invalid password" sends the user to reset a password that will
       * never work again. Point them at the control that does work.
       */
      if (!res.ok && data.code === 'sso_required') { showError(t('auth.sso_required')); return; }
      if (!res.ok) { showError(data.error); return; }
      // Unverified account (hosted hard-gate): no session — prompt to check email.
      if (data.verification_required) { showVerifyNotice(data.email || email); return; }
      // #100: TOTP-enabled accounts get no session yet — a second step verifies a code.
      if (data.mfa_required) { showMfaChallenge(data.mfa_token, !!data.passkey); return; }
      onAuthSuccess(data);
    } catch (err) {
      showError(t('auth.error_login_failed'));
    }
  }

  /*
   * #993: the organization signs its people in against its own directory (Active Directory / LDAP).
   * The password goes to /api/auth/ldap/login, which checks it with the directory and then leaves
   * the same one-shot claim cookie a single sign-on redirect does, so the session is collected the
   * same way. Every refusal about the person is one message; only an unreachable directory differs.
   */
  const LDAP_ERRORS = {
    invalid_credentials: 'auth.ldap_invalid',
    missing_credentials: 'auth.error_email_password_required',
    provider_unavailable: 'auth.ldap_unavailable',
    sso_required: 'auth.sso_err_sso_required',
    domain_not_allowed: 'auth.sso_err_domain_not_allowed',
    registration_disabled: 'auth.sso_err_registration_disabled',
    account_exists_local: 'auth.sso_err_account_exists_local',
    account_exists_other_provider: 'auth.sso_err_account_exists_other_provider',
    subject_mismatch: 'auth.sso_err_subject_mismatch',
    account_disabled: 'auth.sso_err_account_disabled',
    removed_from_org: 'auth.sso_err_removed_from_org',
    email_unverified: 'auth.sso_err_email_unverified',
    no_email: 'auth.sso_err_no_email',
  };
  async function doLdapLogin(email, password) {
    try {
      const res = await fetch('/api/auth/ldap/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 429) { showError(t('auth.ldap_busy')); return; }
      // An account with TOTP gets the same second step as a password sign-in.
      if (res.ok && data.mfa_required) { showMfaChallenge(data.mfa_token, !!data.passkey); return; }
      if (!res.ok || !data.claim) {
        showError(t(LDAP_ERRORS[data.code] || 'auth.sso_failed'));
        return;
      }
      const claim = await fetch('/api/auth/sso/claim', { method: 'POST' });
      if (!claim.ok) throw new Error('claim rejected');
      onAuthSuccess(await claim.json());
    } catch {
      showError(t('auth.error_login_failed'));
    }
  }

  // "Check your email" panel shown when signup/login returns verification_required (hosted).
  // ---- Self-service password reset -------------------------------------------------
  // Two cards swapped into the same login shell. The request step ALWAYS shows the same
  // confirmation regardless of the server's answer, matching the server's deliberate
  // refusal to reveal whether an address exists.
  function showCard(id) {
    ['localAuthForm', 'registerForm', 'mfaForm', 'ssoBlock', 'forgotForm', 'resetForm'].forEach((x) => {
      const el = document.getElementById(x); if (el) el.style.display = (x === id ? 'block' : 'none');
    });
    const errEl = document.getElementById('loginError'); if (errEl) errEl.style.display = 'none';
  }

  const forgotLink = document.getElementById('forgotLink');
  if (forgotLink) forgotLink.addEventListener('click', (e) => {
    e.preventDefault();
    showCard('forgotForm');
    const src = document.getElementById('loginEmail');
    const dst = document.getElementById('forgotEmail');
    if (src && dst) dst.value = src.value; // carry over whatever they already typed
  });

  const forgotBackBtn = document.getElementById('forgotBackBtn');
  if (forgotBackBtn) forgotBackBtn.addEventListener('click', () => showCard('localAuthForm'));

  const forgotSendBtn = document.getElementById('forgotSendBtn');
  if (forgotSendBtn) forgotSendBtn.addEventListener('click', async () => {
    const email = (document.getElementById('forgotEmail').value || '').trim();
    forgotSendBtn.disabled = true;
    try {
      await fetch('/api/auth/forgot-password', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email }),
      });
    } catch (e) { /* deliberately ignored — see below */ }
    // Same confirmation either way. Surfacing a network/server error here would leak
    // whether the address matched, undoing the server-side enumeration resistance.
    document.getElementById('forgotNotice').style.display = 'block';
    forgotSendBtn.disabled = false;
  });

  // A link from the reset email: #/reset-password?token=...
  function resetTokenFromHash() {
    const h = window.location.hash || '';
    const q = h.indexOf('?');
    if (!h.startsWith('#/reset-password') || q < 0) return null;
    return new URLSearchParams(h.slice(q + 1)).get('token');
  }

  const pendingResetToken = resetTokenFromHash();
  if (pendingResetToken) showCard('resetForm');

  const resetBackBtn = document.getElementById('resetBackBtn');
  if (resetBackBtn) resetBackBtn.addEventListener('click', () => { window.location.hash = '#/login'; window.location.reload(); });

  const resetSubmitBtn = document.getElementById('resetSubmitBtn');
  if (resetSubmitBtn) resetSubmitBtn.addEventListener('click', async () => {
    const password = document.getElementById('resetPassword').value || '';
    resetSubmitBtn.disabled = true;
    try {
      const res = await fetch('/api/auth/reset-password', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: pendingResetToken, password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { showError(data.error || t('auth.reset_failed')); resetSubmitBtn.disabled = false; return; }
      // No session is issued by design, so send them through a normal sign-in — which is
      // what keeps TOTP in the loop for accounts that have it.
      showToast(t('auth.reset_done'), 'success');
      window.location.hash = '#/login';
      window.location.reload();
    } catch (e) {
      showError(t('auth.reset_failed'));
      resetSubmitBtn.disabled = false;
    }
  });

  function showVerifyNotice(email) {
    // The server refused a session — make sure no stale token from a prior login lingers,
    // else the router would treat this browser as authenticated and bounce it into the app.
    localStorage.removeItem('token');
    localStorage.removeItem('user');
    ['localAuthForm', 'registerForm', 'mfaForm', 'ssoBlock', 'supportDetails'].forEach((id) => {
      const el = document.getElementById(id); if (el) el.style.display = 'none';
    });
    document.getElementById('verifyNotice').style.display = 'block';
    document.getElementById('verifyEmail').textContent = email || '';
    const errEl = document.getElementById('loginError'); if (errEl) errEl.style.display = 'none';
    document.getElementById('verifyBackBtn').addEventListener('click', () => window.location.reload());
    document.getElementById('verifyResendBtn').addEventListener('click', async () => {
      try {
        await fetch('/api/auth/resend-verification', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email }),
        });
        showToast(t('auth.verify_resent'), 'success'); // always generic (server never leaks existence)
      } catch (e) {
        showToast(t('auth.verify_resend_failed'), 'error');
      }
    });
  }

  // Swap the card to the 6-digit challenge and exchange mfa_token + code for a session.
  function showMfaChallenge(mfaToken, hasPasskey = false) {
    stopConditional();   // the address field it was attached to is going away
    ['localAuthForm', 'registerForm', 'ssoBlock', 'supportDetails'].forEach((id) => {
      const el = document.getElementById(id); if (el) el.style.display = 'none';
    });
    const form = document.getElementById('mfaForm');
    form.style.display = 'block';
    const errEl = document.getElementById('loginError'); if (errEl) errEl.style.display = 'none';
    const codeEl = document.getElementById('mfaCode');
    codeEl.value = '';
    codeEl.focus();

    const verify = async () => {
      const code = codeEl.value.trim();
      if (!code) { showError(t('auth.mfa_code_required')); return; }
      try {
        const res = await fetch('/api/auth/totp/verify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mfa_token: mfaToken, code })
        });
        const data = await res.json();
        if (!res.ok) { showError(data.error || t('auth.mfa_invalid')); codeEl.select(); return; }
        onAuthSuccess(data);
      } catch (err) {
        showError(t('auth.error_login_failed'));
      }
    };
    document.getElementById('mfaVerifyBtn').addEventListener('click', verify);
    /*
     * 3.0: a passkey in place of the code. Only offered when the server said this account has one
     * (`passkey` on the mfa_required answer) and this page can run the ceremony.
     */
    const pkBtn = document.getElementById('mfaPasskeyBtn');
    if (pkBtn && hasPasskey && passkeyUsable) {
      pkBtn.style.display = '';
      pkBtn.addEventListener('click', async () => {
        pkBtn.disabled = true;
        try {
          const opts = await postJson('/api/auth/passkeys/mfa/options', { mfa_token: mfaToken });
          if (!opts.ok) { showError(opts.data.error || t('passkey.err_signin')); return; }
          let response;
          try { response = await getPasskey(opts.data.options); }
          catch (err) { if (!isUserCancel(err)) showError(t('passkey.err_signin')); return; }
          await finishPasskey('/api/auth/passkeys/mfa/verify', { mfa_token: mfaToken, challenge_id: opts.data.challenge_id, response });
        } catch { showError(t('auth.error_login_failed')); }
        finally { pkBtn.disabled = false; }
      });
    }
    codeEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') verify(); });
    document.getElementById('mfaBackBtn').addEventListener('click', () => { window.location.reload(); });
  }

  /*
   * The marketing button this visitor last clicked (homepage / pricing data-cta), if within 30 days.
   * Sent once with the signup so the funnel can tell which button converts; cleared after.
   */
  function signupSource() {
    try {
      const v = JSON.parse(localStorage.getItem('st_signup_src') || 'null');
      localStorage.removeItem('st_signup_src');
      if (v && typeof v.src === 'string' && /^[a-z0-9_-]{1,32}$/.test(v.src) && Date.now() - Number(v.at) < 30 * 86400000) return { signup_src: v.src };
    } catch { /* storage blocked or bad value */ }
    return {};
  }

  /*
   * Where this visitor first and last arrived from (frontend/js/attribution.js on the marketing
   * pages): referring hostname, landing path and UTM tags only. Sent with the signup and cleared once
   * the account exists (a refused attempt keeps them for the retry); the server re-checks every field
   * (lib/referral-source.js).
   */
  function signupAttribution() {
    try {
      const read = (k) => { const v = JSON.parse(localStorage.getItem(k) || 'null'); return v && typeof v === 'object' ? v : null; };
      const first = read('st_touch_first');
      const last = read('st_touch_last');
      if (first || last) return { attribution: { first, last } };
    } catch { /* storage blocked or bad value */ }
    return {};
  }

  // The one-time setup code, when this first-run page asks for one.
  function setupCodeField() {
    const el = document.getElementById('setupCode');
    return el ? { setup_code: el.value.trim() } : {};
  }

  async function doRegister(isFirstUser) {
    const email = document.getElementById(isFirstUser ? 'loginEmail' : 'regEmail').value.trim();
    const password = document.getElementById(isFirstUser ? 'loginPassword' : 'regPassword').value;
    const name = document.getElementById(isFirstUser ? 'loginName' : 'regName')?.value.trim() || '';
    if (!email || !password) { showError(t('auth.error_email_password_required')); return; }
    if (password.length < 8) { showError(t('auth.error_password_min_8')); return; }

    try {
      const res = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password, name, ...(isFirstUser ? setupCodeField() : {}), ...signupSource(), ...signupAttribution(), ...pendingInviteField() })
      });
      const data = await res.json();
      if (!res.ok) { showError(data.error); return; }
      try { localStorage.removeItem('st_touch_first'); localStorage.removeItem('st_touch_last'); } catch { /* storage blocked */ }
      // Hosted signup requires confirming the email before a session is issued.
      if (data.verification_required) { showVerifyNotice(data.email || email); return; }
      onAuthSuccess(data);
    } catch (err) {
      showError(t('auth.error_registration_failed'));
    }
  }

  async function postJson(url, body) {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, data };
  }

  // Shared by sign-in and the second-factor step. False when the server refused.
  async function finishPasskey(url, payload) {
    const r = await postJson(url, payload);
    if (!r.ok) {
      if (r.data.code === 'sso_required') showError(t('auth.sso_required'));
      else if (r.data.code === 'challenge_expired') showError(t('passkey.err_expired'));
      else if (r.status === 429) showError(r.data.error || t('passkey.err_signin'));
      else showError(t('passkey.err_signin'));
      return false;
    }
    if (r.data.verification_required) { showVerifyNotice(r.data.email || ''); return true; }
    onAuthSuccess(r.data);
    return true;
  }

  let conditionalAbort = null;
  function stopConditional() {
    if (conditionalAbort) { try { conditionalAbort.abort(); } catch { /* */ } conditionalAbort = null; }
  }

  // `ctrl` given = the autofill flavour, already registered as conditionalAbort by startConditional.
  async function passkeySignIn({ ctrl = null } = {}) {
    const conditional = !!ctrl;
    if (!conditional) stopConditional();
    try {
      const bind = await passkeyBind();
      const opts = await postJson('/api/auth/passkeys/login/options', bind ? { browser: bind } : {});
      if (conditional && ctrl.signal.aborted) return;   // the button was pressed meanwhile
      if (!opts.ok) { if (!conditional) showError(opts.data.error || t('passkey.err_signin')); return; }
      let response;
      try {
        response = await getPasskey(opts.data.options, conditional ? { mediation: 'conditional', signal: ctrl.signal } : {});
      } catch (err) {
        // Closing the sheet, or our own abort of the autofill request, is not an error to show.
        if (!isUserCancel(err) && !conditional) showError(t('passkey.err_signin'));
        if (!conditional) startConditional();
        return;
      }
      // This autofill request is finished; clear it now so a refusal below can offer a fresh one.
      if (ctrl && conditionalAbort === ctrl) conditionalAbort = null;
      if (!response) return;
      const ok = await finishPasskey('/api/auth/passkeys/login/verify', { challenge_id: opts.data.challenge_id, response, browser: (await passkeyProof(opts.data.nonce)) || undefined });
      if (!ok) startConditional();   // offer the autofill again after a refusal
    } catch {
      if (!conditional) showError(t('auth.error_login_failed'));
    } finally {
      if (ctrl && conditionalAbort === ctrl) conditionalAbort = null;
    }
  }

  async function startConditional() {
    if (!passkeyUsable || conditionalAbort) return;
    // Claimed BEFORE any await, so a button press in the meantime finds something to cancel and the
    // browser never sees two requests at once (it refuses the second).
    const ctrl = new AbortController();
    conditionalAbort = ctrl;
    if (!(await conditionalMediationAvailable()) || ctrl.signal.aborted) {
      if (conditionalAbort === ctrl) conditionalAbort = null;
      return;
    }
    passkeySignIn({ ctrl });
  }

  // Inside the Manager app the provider buttons hand their start URL to the app (startSso above).
  // Delegated on the container, so it holds whenever the buttons render (they can arrive after this
  // runs). The app also intercepts a start URL itself (MainActivity), so neither layer is load-bearing alone.
  if (inManagerApp() && !container.dataset.ssoDelegated) {
    container.dataset.ssoDelegated = '1';
    container.addEventListener('click', (e) => {
      const a = e.target.closest && e.target.closest('a[href^="/api/auth/oidc/"], a[href^="/api/auth/saml/"]');
      if (!a) return;
      e.preventDefault();
      startSso(a.getAttribute('href'));
    }, true);
  }

  /*
   * SSO is a link, not a script.
   *
   * The buttons above are anchors to /api/auth/oidc/<slug>/start, so there is nothing to bind here
   * and no SDK to wait for. What DOES need handling is the trip back: the callback redirects to
   * #/login carrying either a session token or an error code.
   *
   * The token rides in the URL FRAGMENT, which browsers never send to servers and proxies never
   * log — and it is stripped from the address bar before anything else happens, so a shared screen
   * or a copied URL does not carry a live session.
   */
  /*
   * Email-first SSO for organizations.
   *
   * Instance-wide providers are always on the page. An ORG provider is different — it belongs to
   * one customer — so it is fetched by domain once the address looks complete, and only then.
   *
   * Debounced because this fires while someone types, and the endpoint is rate limited; asking on
   * every keystroke would spend a user's whole budget before they finished their own address.
   */
  let lastDomainAsked = '';
  const orgSlot = () => document.getElementById('orgSsoSlot');

  /*
   * Show or hide the password half of the sign-in form.
   *
   * Presentation only — the server refuses a password for these accounts regardless. Restoring it
   * on every negative answer matters as much as hiding it: someone who types an SSO-only address,
   * then corrects it to their own, must get the password box back.
   */
  /*
   * Password visibility has TWO independent drivers, and conflating them is how this got confusing:
   *
   *   identified   — identifier-first. The password box does not exist until an address has been
   *                  submitted, because until then we do not know whether this account uses a
   *                  password at all. This is what lets the org lookup happen before we offer the
   *                  wrong thing.
   *   ssoOnlyDomain — the address belongs to an organization that REQUIRES its own provider. Then a
   *                  password box is not merely going to fail, it is the wrong thing to show.
   *
   * The field appears only when identified AND not SSO-only. Kept as one function so the two can
   * never disagree about what is on screen.
   */
  let identified = false;
  let ssoOnlyDomain = false;
  // #993: the address's organization checks passwords against its own directory (LDAP / AD).
  let ldapDomain = false;

  function applyFormState() {
    // One decision, in one place, from ../lib/login-form-state.js. It used to be computed inline
    // from two mutable flags, which is how first-run setup ended up being undone by a keystroke.
    const state = loginFormState({ isSetup, identified, ssoOnlyDomain });
    const show = state.showPassword ? '' : 'none';
    /*
     * ⚠️ Hide the password FIELD, never its .form-group — the organization SSO slot lives inside
     * that same group, so hiding the container took the single sign-on button down with it.
     */
    for (const id of ['loginPassword', 'loginPasswordLabel']) {
      const el = document.getElementById(id);
      if (el) el.style.display = show;
    }

    /*
     * The primary button is "Next" until an address has been submitted, then "Sign in". One button
     * rather than two, so there is never a choice about which to press.
     */
    const btn = document.getElementById('loginBtn');
    if (btn) btn.textContent = t(state.buttonKey);
    if (btn) btn.style.display = state.showButton ? '' : 'none';

    /*
     * The instance's own providers stay visible at ALL times, by explicit decision: they are the
     * operator's, they are offered to everyone, and the server refuses them for an SSO-only
     * organization anyway. (Previously they were hidden for such domains so the page would not
     * invite the bypass; the cost was a login page that changed shape while you typed.)
     */

    /*
     * "Create Account" and "Forgot your password?" DO go for an SSO-only domain: registration there
     * is refused by the server, and a password reset produces one that can never be used.
     */
    // Nor for a directory (LDAP) organization: the password is the directory's, so it is reset
    // there, and its people are created by signing in.
    const reg = document.getElementById('showRegisterBtn');
    if (reg) reg.style.display = ssoOnlyDomain || ldapDomain ? 'none' : '';
    // 3.0: nor a passkey, which the server refuses for these organizations just as it does a password.
    const pk = document.getElementById('passkeyLoginBtn');
    if (pk) pk.style.display = ssoOnlyDomain ? 'none' : '';
    const forgot = document.getElementById('forgotLink');
    if (forgot) {
      const wrap = forgot.parentElement && forgot.parentElement.tagName === 'P' ? forgot.parentElement : forgot;
      wrap.style.display = ssoOnlyDomain || ldapDomain ? 'none' : '';
    }
  }

  // Kept for the org lookup below, which reasons about SSO-only rather than about identification.
  function setPasswordVisible(visible) {
    ssoOnlyDomain = !visible;
    applyFormState();
  }

  async function lookupOrgSso(email) {
    const at = String(email || '').lastIndexOf('@');
    const domain = at === -1 ? '' : email.slice(at + 1).trim().toLowerCase();
    const slot = orgSlot();
    if (!slot) return;
    // Nothing to ask about until there is a domain with a dot in it.
    if (!domain || !domain.includes('.')) {
      ldapDomain = false;
      slot.style.display = 'none'; slot.innerHTML = ''; lastDomainAsked = ''; setPasswordVisible(true); return;
    }
    if (domain === lastDomainAsked) return;
    try {
      const res = await fetch(`/api/auth/sso/discover?email=${encodeURIComponent(email)}`);
      /*
       * ⚠️ Check the STATUS, not just that a body parsed.
       *
       * The comment below has always said a tripped rate limit must not poison the domain — and it
       * did anyway, because a 429 body is perfectly valid JSON: res.json() resolved, `data.sso`
       * came back undefined, so the single sign-on button was hidden, the password box restored,
       * and `lastDomainAsked` recorded — permanently, for the life of the page. On an SSO-only
       * domain that is the worst possible outcome: the password box the user is then offered gets
       * 403, and the button they are told to use is not on the screen. Discover is 10/min per IP,
       * so a handful of colleagues behind one office address is enough to trigger it.
       */
      if (!res.ok) throw new Error(`discover ${res.status}`);
      const data = await res.json();
      // Remembered only after a SUCCESSFUL answer.
      lastDomainAsked = domain;
      ldapDomain = !!(data.sso && data.ldap);
      if (!data.sso) { slot.style.display = 'none'; slot.innerHTML = ''; setPasswordVisible(true); return; }
      /*
       * #993: a directory (LDAP / AD) organization. There is nowhere to redirect to: the password box
       * IS its sign-in, even when the organization requires its own sign-in, so it is shown, with a
       * line saying which password it wants.
       */
      if (ldapDomain) {
        setPasswordVisible(true);
        slot.innerHTML = '';
        const hint = document.createElement('div');
        hint.style.cssText = 'font-size:12px;color:var(--text-muted);text-align:center';
        hint.textContent = t('auth.ldap_hint');
        slot.appendChild(hint);
        /*
         * Someone at this domain who still has a password of OUR OWN (for example the admin who set
         * the directory up) needs a way to use it, or adding a directory would lock them out of the
         * login page. Not offered when the organization requires its own sign-in: the server
         * refuses that password anyway.
         */
        if (!data.required) {
          const local = document.createElement('button');
          local.type = 'button';
          local.style.cssText = 'display:block;margin:4px auto 0;font-size:12px;background:none;border:0;'
            + 'color:var(--text-secondary);text-decoration:underline;cursor:pointer';
          local.textContent = t('auth.ldap_use_local');
          local.addEventListener('click', () => {
            ldapDomain = false;
            slot.style.display = 'none';
            slot.innerHTML = '';
            applyFormState();
            document.getElementById('loginPassword')?.focus();
          });
          slot.appendChild(local);
        }
        slot.style.display = '';
        return;
      }
      /*
       * When the organization REQUIRES its identity provider, the password box is not merely going
       * to fail — it is the wrong thing to offer. Showing it invites someone to type a password,
       * be refused, and go and reset a password that will never work again. Hidden, not disabled,
       * so there is one obvious way forward.
       */
      setPasswordVisible(!data.required);
      /*
       * A FORM, not a link, and a deliberately generic label.
       *
       * The lookup tells us only that this domain uses SSO — never which provider or whose it is,
       * because that would identify a customer to anyone who guessed a domain. The server does the
       * mapping again on submit, so the slug is never published to the page. POST keeps the address
       * out of the URL, browser history and any Referer the provider's page would send.
       */
      /*
       * A BUTTON that fetches and then navigates — not a form that submits.
       *
       * The dashboard's CSP is `form-action 'self'`, and Chrome applies it across the whole
       * redirect chain, so a form POST that 302s on to the customer's identity provider was
       * ABORTED with nothing shown to the user at all. The provider origins cannot be allowlisted
       * because customers supply them. A script-initiated navigation is not covered by
       * form-action, so the page asks the server where to go and goes there.
       *
       * Styled secondary: "Sign In" is the primary action while a password still works, and two
       * identical blue buttons stacked one above the other sent people to their IdP by muscle
       * memory after typing a password.
       */
      slot.innerHTML = `
        <button type="button" id="orgSsoBtn" class="btn ${data.required ? 'btn-primary' : 'btn-secondary'}"
                style="width:100%;justify-content:center;padding:10px">
          ${t('auth.signin_sso')}
        </button>
        <div style="font-size:11px;color:var(--text-muted);margin-top:6px;text-align:center">
          ${t('auth.sso_org_hint')}
        </div>`;
      slot.style.display = '';

      const btn = slot.querySelector('#orgSsoBtn');
      if (btn) btn.addEventListener('click', async () => {
        btn.disabled = true;
        try {
          const r = await fetch('/api/auth/sso/start', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({ email }),
          });
          const body = await r.json().catch(() => ({}));
          if (!r.ok || !body.start_url) throw new Error(body.error || `start ${r.status}`);
          startSso(body.start_url);
        } catch {
          btn.disabled = false;
          showError(t('auth.sso_err_provider_unavailable'));
        }
      });
    } catch {
      // A failed lookup must never block a password login — the form still works, and the password
      // box comes back rather than leaving someone staring at a form with no way to submit it.
      ldapDomain = false;
      slot.style.display = 'none';
      slot.innerHTML = '';
      setPasswordVisible(true);
    }
  }

  /*
   * #950: "Sign in with single sign-on". Asks discover (10/min per IP) whether the address's domain
   * has an organization provider, and goes there on a yes, exactly as the button lookupOrgSso draws.
   * It never calls /sso/start for a domain discover said no to, so it adds no misses to start's
   * budget (routes/auth.js SSO_START_MISS_MAX), and it never says which provider or whose.
   */
  async function orgSsoStart(email) {
    const r = await fetch('/api/auth/sso/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ email }),
    });
    const body = await r.json().catch(() => ({}));
    // #993: a directory (LDAP) organization has no redirect; its sign-in is the password box.
    if (r.ok && body.ldap) { await identify(); return; }
    if (!r.ok || !body.start_url) throw new Error(body.error || `start ${r.status}`);
    startSso(body.start_url);
  }
  document.getElementById('genericSsoBtn')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const emailEl = document.getElementById('loginEmail');
    const email = (emailEl?.value || '').trim();
    const at = email.lastIndexOf('@');
    if (at < 1 || !email.slice(at + 1).includes('.')) {
      showError(t('auth.generic_sso_need_email'));
      emailEl?.focus();
      return;
    }
    btn.disabled = true;
    try {
      const res = await fetch(`/api/auth/sso/discover?email=${encodeURIComponent(email)}`);
      if (res.status === 429) { showError(t('auth.generic_sso_busy')); return; }
      if (!res.ok) throw new Error(`discover ${res.status}`);
      const data = await res.json();
      if (!data.sso) { showError(t('auth.generic_sso_none')); return; }
      await orgSsoStart(email);
    } catch {
      showError(t('auth.sso_err_provider_unavailable'));
    } finally {
      btn.disabled = false;
    }
  });

  /*
   * The lookup now runs on SUBMIT (identify()), not on every keystroke.
   *
   * Identifier-first made the debounced version both redundant and wrong: redundant because nothing
   * is shown until an address is submitted anyway, and wrong because it would answer for a
   * half-typed domain and change the form under someone mid-address. It also spent a rate-limit
   * budget of 10/min per IP on people who had not finished typing — an office behind one address
   * could exhaust it without a single sign-in attempt.
   *
   * ⚠️ Applied HERE, after the `let identified` / `let ssoOnlyDomain` declarations above. Called any
   * earlier it would throw on the temporal dead zone, which on this page means a login form that
   * never renders.
   */
  if (isSetup) identified = true;   // first-run setup needs both fields at once
  applyFormState();

  /*
   * 3.0: passkeys. Two ways in, one finisher:
   *   - the button: a modal "choose a passkey" sheet, no address typed;
   *   - autofill (conditional mediation): the browser lists passkeys under the address field, so
   *     someone who starts typing their address can just pick one. It is a pending request that
   *     waits for the person; it must be ABORTED before the modal one starts, or the browser refuses
   *     the second.
   * The server's answer is handled exactly like a password login's (session, verification notice,
   * or an SSO-only refusal).
   */
  if (passkeyUsable) {
    document.getElementById('passkeyLoginBtn')?.addEventListener('click', () => passkeySignIn());
    startConditional();
  }

  /*
   * Completing an SSO login.
   *
   * The callback no longer hands the session token back in the URL — that was a login-CSRF hole,
   * because a crafted link could install an ATTACKER'S token and quietly sign the victim into their
   * account. The server now leaves it in a one-shot httpOnly cookie and we exchange it here, which
   * a link cannot forge.
   *
   * Wrapped in an async IIFE because setupHandlers() is not async; `await` at this level is a
   * SyntaxError that takes the whole module graph down with it, since app.js imports this file
   * statically and there is no bundler to catch it first.
   */
  const ssoParams = new URLSearchParams((window.location.hash.split('?')[1] || ''));
  const ssoReturning = ssoParams.get('sso') === '1';
  const ssoError = ssoParams.get('sso_error');

  if (ssoReturning || ssoError) {
    // Keep any real query string; only the hash carried the SSO markers.
    history.replaceState(null, '', window.location.pathname + window.location.search + '#/login');
  }

  if (ssoReturning) {
    (async () => {
      try {
        const res = await fetch('/api/auth/sso/claim', { method: 'POST' });
        if (!res.ok) throw new Error('claim rejected');
        const data = await res.json();
        onAuthSuccess(data);
      } catch {
        showToast(t('auth.sso_failed'), 'error');
      }
    })();
  } else if (ssoError) {
    // Every code the callback can emit has a message; an unknown one still says something true
    // rather than failing silently, which is how the previous implementation behaved on every click.
    const known = ['expired', 'bad_state', 'no_code', 'no_email', 'email_unverified',
      'verification_failed', 'provider_refused', 'provider_unavailable', 'unknown_provider',
      'registration_disabled', 'account_exists_local', 'subject_mismatch', 'server_error',
      'domain_not_allowed', 'account_exists_other_provider', 'sso_required', 'saml_transient_nameid', 'account_disabled',
      'setup_code_required', 'removed_from_org'];
    const key = known.includes(ssoError) ? `auth.sso_err_${ssoError}` : 'auth.sso_failed';
    showToast(t(key), 'error');
  }
}

/*
 * 3.0: begin single sign-on. On the web, a navigation. Inside the ScreenTinker Manager app, the app
 * runs it in the phone's browser (Google and most providers refuse an embedded WebView) and takes
 * the session back over its own hand-off (routes/auth.js /sso/app-exchange).
 */
function startSso(startUrl) {
  const bridge = window.STManager;
  if (inManagerApp() && bridge && typeof bridge.startSso === 'function') { bridge.startSso(startUrl); return; }
  window.location.assign(startUrl);
}

function onAuthSuccess(data) {
  // Defensive: only a response that actually carries a session token logs the user in. A
  // tokenless response (e.g. verification_required / mfa_required) must never be stored as a
  // session — otherwise isAuthenticated() would pass on the string "undefined" and the router
  // would bounce an un-authenticated browser into the app / setup wizard.
  if (!data || !data.token) return;
  localStorage.setItem('token', data.token);
  localStorage.setItem('user', JSON.stringify(data.user));
  /*
   * ⚠️ replaceState, never `location.hash = '#/'`. Assigning the hash fires hashchange, and route()
   * then runs in THIS page while the reload is still on its way: it picked up a stashed invite
   * (app.js consumeAcceptInvite), accepted it, and the reload landed mid switch-workspace. The
   * member was added but the new page booted in their own workspace (a new signup's empty one,
   * so the first-run guide too). Only the reloaded page may route.
   */
  history.replaceState(null, '', window.location.pathname + window.location.search + '#/');
  window.location.reload();
}

export function cleanup() {}

/*
 * QA pass 3 (journey-f1): an invite link opened while signed out is stashed by app.js
 * (pending_invite) and lands here. Say who invited them to which workspace and as what, fill in the
 * address the invite is for, and open Create account (most invitees are new; "Back to sign in" is
 * right under it). The server never says whether an account exists for the address.
 */
function pendingInviteId() {
  try { return (JSON.parse(localStorage.getItem('pending_invite') || 'null') || {}).inviteId || null; } catch { return null; }
}
// Sent with a sign-up so an invited person can register on a server with public sign-up off.
function pendingInviteField() {
  const id = pendingInviteId();
  return typeof id === 'string' && id ? { invite_id: id } : {};
}

async function showInviteWelcome() {
  const inviteId = pendingInviteId();
  if (!inviteId) return;
  let inv = null;
  try {
    const r = await fetch(`/api/auth/invite-preview/${encodeURIComponent(inviteId)}`);
    if (r.ok) inv = await r.json();
  } catch { inv = null; }
  const box = document.getElementById('inviteWelcome');
  if (!inv || !box) return;
  const role = t(`members.role.${['workspace_admin', 'workspace_editor', 'workspace_viewer'].includes(inv.role) ? inv.role : 'workspace_editor'}`);
  const strong = document.createElement('strong');
  strong.textContent = inv.invited_by
    ? t('auth.invite.welcome', { who: inv.invited_by, workspace: inv.workspace_name || '', role })
    : t('auth.invite.welcome_anon', { workspace: inv.workspace_name || '', role });
  const line = document.createElement('div');
  line.style.cssText = 'margin-top:4px;color:var(--text-secondary)';
  line.textContent = t('auth.invite.next_register', { email: inv.email || '' });
  box.replaceChildren(strong, line);
  box.hidden = false;
  for (const id of ['loginEmail', 'regEmail']) {
    const el = document.getElementById(id);
    if (el && !el.value && inv.email) el.value = inv.email;
  }
  // Public sign-up off: the invite still lets this address register (routes/auth.js /register).
  if (document.getElementById('registerForm')) {
    document.getElementById('localAuthForm').style.display = 'none';
    document.getElementById('registerForm').style.display = 'block';
    document.getElementById('regName')?.focus();
  }
}
