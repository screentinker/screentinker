import { forgetPasskey } from '../lib/browser-key.js';
import { api } from '../api.js';
import { SPONSOR_URL } from '../components/plan-nudges.js';
import { mountCanvaSettings } from '../components/canva-settings.js';
import * as whatsNew from '../components/whats-new.js';
import { showToast } from '../components/toast.js';
import { getLanguage, getAvailableLanguages, t } from '../i18n.js';
import { confirmDialog, promptDialog, alertDialog } from '../components/library/dialog.js';
import { esc, isPlatformAdmin, inManagerApp, showOrgOverview } from '../utils.js';
import { settingsAccountOnly } from '../lib/hidden-pages.js';
import { passkeysSupported, suggestedPasskeyName } from '../lib/passkeys.js';
import { addPasskey, unavailableMessage } from '../components/passkey-setup.js';
import { signOutToSignIn } from '../components/delete-account.js';
import { resetBranding, applyAccent } from '../branding.js';
import { mountCorporateSettings } from '../components/corporate-settings.js';
import { mountStorageSettings } from '../components/storage-settings.js';
import { mountM365Settings, mountGoogleDriveSettings } from '../components/m365-settings.js';
import { mountBiConnections } from '../components/bi-connections-settings.js';
import { mountSocialConnections } from '../components/social-connections-settings.js';
import { mountRoomSettings } from '../components/room-settings.js';
import { mountLanFenceSettings } from '../components/lan-fence-settings.js';
import { mountAiSettings } from '../components/ai-settings.js';
import { mountScimSettings } from '../components/scim-settings.js';
import { mountEnrollmentKeys } from '../components/enrollment-keys-settings.js';
import { mountBrandKit } from '../components/brand-kit-editor.js';
import { formatRow, buyPack, usd } from '../components/ai-hosted-picker.js';
import { mountDeleteAccountCard } from '../components/delete-account.js';
import { mountEmailChange } from '../components/email-change.js';
import { mountLeaveOrganizations } from '../components/leave-organization.js';
import { mountThemePicker } from '../components/theme-picker.js';
import { bindLanguagePicker, applyLanguage, refocusAfterRedraw } from '../components/language-menu.js';

export async function render(container) {
  const serverUrl = `${window.location.protocol}//${window.location.host}`;
  // Fetch fresh user from the server — plan_id and role may have been changed
  // by an admin since login. Fall back to localStorage if the request fails.
  let user;
  try { user = await api.getMe(); localStorage.setItem('user', JSON.stringify(user)); }
  catch { user = JSON.parse(localStorage.getItem('user') || '{}'); }
  const isSuperAdmin = isPlatformAdmin(user);
  // #14: the legacy 'admin' platform role was normalized away; platform-level
  // admin is now just isPlatformAdmin. (Elevated capability otherwise comes from
  // org/workspace membership, gated in the members views, not users.role.)
  const isAdmin = isSuperAdmin;
  const canManageOrgSecurity = isSuperAdmin || user.current_org_role === 'org_owner' || user.current_org_role === 'org_admin';
  // Branding belongs to the workspace: the server lets its admins save it (routes/white-label.js,
  // requireWorkspaceAdmin). The section used to sit inside the platform-admin block, so on hosted
  // an Enterprise customer's own admins never saw it and only the platform team could brand them.
  // QA pass 5: moving ONE workspace. Its admins (and the organization's) can export all of it,
  // whoever created each item; the server checks the same rule (GET /api/status/export?scope=workspace).
  const canExportWorkspace = !!user.current_workspace_id
    && (user.current_org_role === 'org_owner' || user.current_org_role === 'org_admin' || user.current_workspace_role === 'workspace_admin');
  const canBrandWorkspace = isSuperAdmin || (!!user.current_workspace_id
    && (user.current_org_role === 'org_owner' || user.current_org_role === 'org_admin' || user.current_workspace_role === 'workspace_admin'));
  // The opt-out is self-hosted only (the server refuses it on hosted). A hosted org that turned it off
  // before 3.2.4 still sees the switch, so it can turn isolation back on.
  const widgetIsolationDisabled = !!user.current_organization?.widget_sandbox_isolation_disabled;
  const WIDGET_ISOLATION_CONFIRM_PHRASE = 'I understand I am enabling a security hole';
  const liveFieldPatchOn = !!user.current_organization?.live_field_patch;

  // #83: the "About" version was hardcoded (showed v1.4.1 regardless of the build).
  // Read it from the server (/api/version) the same way the admin view does.
  let appVersion = '';
  try { appVersion = ((await fetch('/api/version').then(r => r.json())).version) || ''; } catch { /* leave blank on failure */ }

  // QA pass 3 (journey-2): a member group that hides Settings hides the workspace part only. The
  // personal sections (data-personal) stay: password, two-factor, passkeys, sessions, language.
  const accountOnly = settingsAccountOnly(user);
  // On a wrapper, not on the shared #app container: a second route() can run cleanup() between two
  // renders of this page, and the class must belong to the render that drew the sections.
  container.innerHTML = `<div class="${accountOnly ? 'settings-account-only' : 'settings-page'}">
    <div class="page-header">
      <div>
        <h1>${t('settings.title')} <span class="help-tip" data-tip="${t('settings.help_tip')}">?</span></h1>
        <div class="subtitle">${accountOnly ? esc(t('settings.account_only_subtitle')) : t('settings.subtitle')}</div>
      </div>
    </div>

    <!-- How the dashboard looks (components/theme-picker.js). First, because it is the setting people
         look for on their first visit here. -->
    <div class="settings-section" id="appearanceCard" data-personal>
      <h3>${t('appearance.title')}</h3>
      <p style="font-size:13px;color:var(--text-secondary);margin-bottom:12px">${t('appearance.intro')}</p>
      <div id="appearanceBody"></div>
    </div>
    <!-- QA pass 3 (journey-f3): the language used to be the 45th section, ~13,000 px down. -->
    <div class="settings-section" id="languageCard" data-personal>
      <h3>${t('settings.language')}</h3>
      <select id="langSelect" class="input" style="width:200px;background:var(--bg-input)" aria-label="${esc(t('settings.language'))}">
        ${getAvailableLanguages().map(l => `<option value="${l.code}" ${l.code === getLanguage() ? 'selected' : ''}>${l.name}</option>`).join('')}
      </select>
    </div>
    <div class="settings-section" id="accountCard" data-personal>
      <h3>${t('settings.account')}</h3>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px">
        <div class="form-group"><label>${t('auth.email')}</label><input type="email" class="input" value="${esc(user.email || '')}" disabled><div id="emailChangeBody"></div></div>
        <div class="form-group"><label>${t('auth.name')}</label><input type="text" id="acctName" class="input" value="${esc(user.name || '')}"></div>
      </div>
      <div class="form-group" style="margin-top:12px">
        <label style="display:flex;align-items:center;gap:8px;cursor:pointer">
          <input type="checkbox" id="acctEmailAlerts" ${user.email_alerts ? 'checked' : ''}>
          <span>${t('settings.email_alerts')}</span>
        </label>
      </div>
      <button class="btn btn-secondary btn-sm" id="saveAcctBtn">${t('settings.save_profile')}</button>

      ${user.auth_provider === 'local' ? `
      <div style="border-top:1px solid var(--border);margin-top:20px;padding-top:16px">
        <h4 style="font-size:14px;margin-bottom:8px">${t('settings.change_password')}</h4>
        <p style="color:var(--text-muted);font-size:12px;margin-bottom:12px">${t('settings.password_min_8')}</p>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px">
          <div class="form-group"><label>${t('settings.current_password')}</label><input type="password" id="acctCurrentPw" class="input" autocomplete="current-password"></div>
          <div class="form-group"><label>${t('settings.new_password')}</label><input type="password" id="acctNewPw" class="input" autocomplete="new-password"></div>
          <div class="form-group"><label>${t('settings.confirm_new_password')}</label><input type="password" id="acctConfirmPw" class="input" autocomplete="new-password"></div>
        </div>
        <button class="btn btn-primary btn-sm" id="changePwBtn">${t('settings.change_password')}</button>
      </div>
      ` : `
      <p style="color:var(--text-muted);font-size:12px;margin-top:16px">${t('settings.sso_note', { provider: esc(user.auth_provider || 'SSO') })}</p>
      `}

      <!--
        Sign-in method (#258). An account has exactly ONE credential: a password, or one
        instance-wide provider. Linking deletes the password; unlinking requires a new one in the
        same step, so the account is never briefly left with no way in. Populated by loadSsoLink().
      -->
      <div id="ssoLinkBlock" style="border-top:1px solid var(--border);margin-top:20px;padding-top:16px">
        <h4 style="font-size:14px;margin-bottom:8px">${t('settings.signin_method')}</h4>
        <p style="color:var(--text-muted);font-size:12px">…</p>
      </div>

      <!-- Two-factor authentication (#100). Populated by load2FA() from /auth/totp/status. -->
      <div id="twoFactorBlock" style="border-top:1px solid var(--border);margin-top:20px;padding-top:16px">
        <h4 style="font-size:14px;margin-bottom:8px">${t('settings.2fa_title')}</h4>
        <p style="color:var(--text-muted);font-size:12px">…</p>
      </div>

      <!-- 3.0: passkeys. Populated by loadPasskeys() from /auth/passkeys. -->
      <div id="passkeyBlock" style="border-top:1px solid var(--border);margin-top:20px;padding-top:16px">
        <h4 style="font-size:14px;margin-bottom:8px">${t('passkey.title')}</h4>
        <p style="color:var(--text-muted);font-size:12px">…</p>
      </div>

      <!-- 3.0: every session carries the account's token_version; bumping it ends the others. -->
      <div style="border-top:1px solid var(--border);margin-top:20px;padding-top:16px">
        <h4 style="font-size:14px;margin-bottom:8px">${t('settings.sessions_title')}</h4>
        <p style="color:var(--text-muted);font-size:12px;margin-bottom:12px">${t('settings.sessions_desc')}</p>
        <button class="btn btn-secondary btn-sm" id="revokeOtherSessionsBtn">${t('settings.sessions_revoke')}</button>
      </div>
    </div>

    <!-- Per-organization SSO. Hidden unless the signed-in user administers an organization: this
         is the most security-relevant setting a tenant has, so it is not shown to members who
         cannot change it. Instance-wide providers are the operator's business and are configured
         by environment, not here. -->
    <!-- Head office (corporate) playlists and emergency alerts. Org owners and admins only;
         components/corporate-settings.js fills it, and leaves it hidden for everyone else. -->
    <div class="settings-section" id="corporateCard" style="display:none"></div>

    <!-- 3.0 The workspace brand kit Make a sign uses (components/brand-kit-editor.js). Every member
         sees it; a view-only member sees it read-only, and the server refuses their writes. -->
    <div class="settings-section" id="brandKitCard">
      <h3>${esc(t('signs.brand.title'))}</h3>
      <p style="color:var(--text-muted);font-size:13px;margin-bottom:12px">${esc(t('signs.brand.intro'))} <a href="#/signs">${esc(t('signs.task'))} &rarr;</a></p>
      <div id="brandKitHost" class="bk-settings"></div>
    </div>

    <!-- 3.0 switch to ScreenTinker (views/migrate.js). The page itself says so to a view-only member. -->
    <div class="settings-section" id="migrateCard">
      <h3>${esc(t('migrate.title'))}</h3>
      <p style="color:var(--text-muted);font-size:13px;margin-bottom:12px">${esc(t('migrate.subtitle'))}</p>
      <a class="btn btn-secondary btn-sm" href="#/migrate">${esc(t('migrate.simple.offer_link'))}</a>
    </div>

    <!-- Where media is stored (org owners/admins). Mounted only for them; the server enforces it. -->
    <div class="settings-section" id="storageCard" style="display:none"></div>
    <div class="settings-section" id="m365Card" style="display:none"></div>
    <div class="settings-section" id="gdriveCard" style="display:none"></div>
    <div class="settings-section" id="biCard" style="display:none"></div>
    <div class="settings-section" id="socialConnCard" style="display:none"></div>

    <div class="settings-section" id="canvaSettingsCard" style="display:none"></div>
    <div class="settings-section" id="roomsCard" style="display:none"></div>
    <div class="settings-section" id="lanFenceCard" style="display:none"></div>
    <!-- Settings > AI (components/ai-settings.js): provider, models, images, speech-to-text and
         "Local / private". Workspace admins only, as PUT /api/ai/settings is; linked as
         #/settings?section=ai from every AI feature and the old AI settings buttons. -->
    <div class="settings-section" id="aiSettingsCard" style="display:none"></div>

    <div class="settings-section" id="ssoCard" style="display:none">
      <h3>${t('sso.title')}</h3>
      <p style="color:var(--text-muted);font-size:12px;margin-bottom:8px">${t('sso.blurb')}</p>
      <div id="ssoList"></div>
      <details id="ssoAddDetails" style="margin-top:12px">
        <summary style="cursor:pointer;font-size:13px">${t('sso.add')}</summary>
        <div style="margin-top:12px;display:grid;gap:10px;max-width:560px">
          <div class="form-group"><label>${t('sso.f_protocol')}</label>
            <select id="ssoKind" class="input">
              <option value="oidc">${t('sso.protocol_oidc')}</option>
              <option value="saml">${t('sso.protocol_saml')}</option>
              <option value="ldap">${t('sso.protocol_ldap')}</option>
            </select></div>
          <div class="form-group"><label>${t('sso.f_name')}</label>
            <input type="text" id="ssoName" class="input" placeholder="Acme SSO"></div>
          <div id="ssoSamlFields" style="display:none;gap:10px">
            <div class="form-group"><label>${t('sso.f_saml_metadata')}</label>
              <textarea id="ssoSamlMetadata" class="input" rows="4" spellcheck="false" style="font-family:monospace;font-size:11px"></textarea>
              <div style="font-size:11px;color:var(--text-muted);margin-top:4px">${t('sso.f_saml_metadata_hint')}</div></div>
            <div class="form-group"><label>${t('sso.f_saml_entity_id')}</label>
              <input type="text" id="ssoSamlEntityId" class="input" placeholder="https://sts.windows.net/…/"></div>
            <div class="form-group"><label>${t('sso.f_saml_sso_url')}</label>
              <input type="url" id="ssoSamlSsoUrl" class="input" placeholder="https://login.example.com/saml2"></div>
            <div class="form-group"><label>${t('sso.f_saml_cert')}</label>
              <textarea id="ssoSamlCert" class="input" rows="3" spellcheck="false" style="font-family:monospace;font-size:11px" placeholder="-----BEGIN CERTIFICATE-----"></textarea></div>
          </div>
          <!-- #993: Active Directory / LDAP. The bind password is write-only: never shown again. -->
          <div id="ssoLdapFields" style="display:none;gap:10px">
            <div class="form-group"><label>${t('sso.f_ldap_url')}</label>
              <input type="text" id="ssoLdapUrl" class="input" placeholder="ldaps://dc1.acme.local:636" spellcheck="false">
              <div style="font-size:11px;color:var(--text-muted);margin-top:4px">${t('sso.f_ldap_url_hint')}</div></div>
            <label style="display:flex;align-items:center;gap:6px;font-size:13px">
              <input type="checkbox" id="ssoLdapStartTls"> ${t('sso.f_ldap_starttls')}</label>
            <div class="form-group"><label>${t('sso.f_ldap_ca')}</label>
              <textarea id="ssoLdapCa" class="input" rows="3" spellcheck="false" style="font-family:monospace;font-size:11px" placeholder="-----BEGIN CERTIFICATE-----"></textarea>
              <div style="font-size:11px;color:var(--text-muted);margin-top:4px">${t('sso.f_ldap_ca_hint')}</div></div>
            <div class="form-group"><label>${t('sso.f_ldap_bind_dn')}</label>
              <input type="text" id="ssoLdapBindDn" class="input" placeholder="CN=screentinker-svc,OU=Service Accounts,DC=acme,DC=local" spellcheck="false"></div>
            <div class="form-group"><label>${t('sso.f_ldap_bind_password')}</label>
              <input type="password" id="ssoLdapBindPassword" class="input" autocomplete="new-password">
              <div style="font-size:11px;color:var(--text-muted);margin-top:4px">${t('sso.f_ldap_bind_password_hint')}</div></div>
            <div class="form-group"><label>${t('sso.f_ldap_search_base')}</label>
              <input type="text" id="ssoLdapSearchBase" class="input" placeholder="OU=Staff,DC=acme,DC=local" spellcheck="false"></div>
            <div class="form-group"><label>${t('sso.f_ldap_search_filter')}</label>
              <input type="text" id="ssoLdapSearchFilter" class="input" value="(mail={{email}})" spellcheck="false">
              <div style="font-size:11px;color:var(--text-muted);margin-top:4px">${t('sso.f_ldap_search_filter_hint')}</div></div>
            <div class="form-group"><label>${t('sso.f_ldap_email_attr')}</label>
              <input type="text" id="ssoLdapEmailAttr" class="input" value="mail" spellcheck="false"></div>
            <div class="form-group"><label>${t('sso.f_ldap_name_attr')}</label>
              <input type="text" id="ssoLdapNameAttr" class="input" value="displayName" spellcheck="false"></div>
            <div class="form-group"><label>${t('sso.f_ldap_group_dn')}</label>
              <input type="text" id="ssoLdapGroupDn" class="input" spellcheck="false">
              <div style="font-size:11px;color:var(--text-muted);margin-top:4px">${t('sso.f_ldap_group_dn_hint')}</div></div>
            <div class="form-group"><label>${t('sso.f_ldap_max_attempts')}</label>
              <input type="number" id="ssoLdapMaxAttempts" class="input" min="1" max="20" value="3"></div>
            <div class="form-group"><label>${t('sso.f_ldap_window')}</label>
              <input type="number" id="ssoLdapWindow" class="input" min="5" max="1440" value="30">
              <div style="font-size:11px;color:var(--text-muted);margin-top:4px">${t('sso.f_ldap_lockout_hint')}</div></div>
          </div>
          <div id="ssoOidcFields" style="display:grid;gap:10px">
          <div class="form-group"><label>${t('sso.f_issuer')}</label>
            <input type="url" id="ssoIssuer" class="input" placeholder="https://login.example.com">
            <div style="font-size:11px;color:var(--text-muted);margin-top:4px">${t('sso.f_issuer_hint')}</div></div>
          <div class="form-group"><label>${t('sso.f_client_id')}</label>
            <input type="text" id="ssoClientId" class="input"></div>
          <div class="form-group"><label>${t('sso.f_client_secret')}</label>
            <input type="password" id="ssoClientSecret" class="input" autocomplete="new-password">
            <div style="font-size:11px;color:var(--text-muted);margin-top:4px">${t('sso.f_client_secret_hint')}</div></div>
          </div>
          <div class="form-group"><label>${t('sso.f_domains')}</label>
            <input type="text" id="ssoDomains" class="input" placeholder="acme.com, acme.co.uk">
            <div style="font-size:11px;color:var(--text-muted);margin-top:4px">${t('sso.f_domains_hint')}</div></div>
          <div><button class="btn btn-primary btn-sm" id="ssoCreateBtn">${t('sso.create')}</button></div>
        </div>
      </details>
    </div>

    <!-- 3.0: SCIM user provisioning (components/scim-settings.js). Org owners/admins; hidden otherwise. -->
    <div class="settings-section" id="scimCard" style="display:none"></div>

    <div class="settings-section">
      <h3>${t('apitoken.title')}</h3>
      <p style="color:var(--text-muted);font-size:12px;margin-bottom:8px">${t('apitoken.desc')}</p>
      <p style="font-size:13px;margin-bottom:16px"><a href="/docs" target="_blank" rel="noopener" style="color:var(--accent)">${t('apitoken.docs_link')}</a></p>
      <div style="display:flex;gap:8px;align-items:flex-end;flex-wrap:wrap;margin-bottom:16px">
        <div class="form-group" style="margin-bottom:0;flex:1;min-width:180px">
          <label>${t('apitoken.col_name')}</label>
          <input type="text" id="tokName" class="input" placeholder="${esc(t('apitoken.name_placeholder'))}">
        </div>
        <div class="form-group" style="margin-bottom:0;min-width:200px">
          <label>${t('apitoken.col_scope')}</label>
          <select id="tokScope" class="input" style="background:var(--bg-input)">
            <option value="read">${esc(t('apitoken.scope_read'))}</option>
            <option value="write">${esc(t('apitoken.scope_write'))}</option>
            <option value="full">${esc(t('apitoken.scope_full'))}</option>
            <option value="agency">${esc(t('apitoken.scope_agency'))}</option>
          </select>
        </div>
        <button class="btn btn-primary btn-sm" id="createTokenBtn">${t('apitoken.create')}</button>
      </div>
      <div id="agencyPlaylistPicker" style="display:none;margin-bottom:16px;padding:12px;border:1px solid var(--border);border-radius:var(--radius);background:var(--bg-secondary)">
        <label style="display:block;font-weight:500;margin-bottom:4px">${t('apitoken.agency_playlists_label')}</label>
        <p style="color:var(--text-muted);font-size:12px;margin-bottom:8px">${t('apitoken.agency_playlists_hint')}</p>
        <div id="agencyPlaylistList" style="display:flex;flex-direction:column;gap:6px;max-height:200px;overflow:auto"></div>
        <label style="display:flex;gap:8px;align-items:center;margin-top:12px;font-weight:500">
          <input type="checkbox" id="tokAutoPublish"> ${t('apitoken.auto_publish_label')}
        </label>
        <p style="color:var(--text-muted);font-size:12px;margin:4px 0 0">${t('apitoken.auto_publish_hint')}</p>
        <label style="display:block;font-weight:500;margin-top:12px;margin-bottom:4px">${t('apitoken.agency_folder_label')}</label>
        <p style="color:var(--text-muted);font-size:12px;margin-bottom:8px">${t('apitoken.agency_folder_hint')}</p>
        <select id="tokUploadFolder" class="input" style="width:100%"><option value="">${t('apitoken.agency_folder_auto')}</option></select>
      </div>
      <div id="tokenSecretBox" style="display:none"></div>
      <div id="tokenList"><p style="color:var(--text-muted);font-size:13px">${t('settings.loading_users')}</p></div>
      <div id="tokenEditPanel" style="display:none"></div>
      ${canManageOrgSecurity && user.current_organization?.id ? `
      <h4 style="font-size:14px;margin:24px 0 4px">${esc(t('apitoken.org_title'))}</h4>
      <p style="color:var(--text-muted);font-size:12px;margin-bottom:8px">${esc(t('apitoken.org_desc'))}</p>
      <div id="orgTokenList"><p style="color:var(--text-muted);font-size:13px">${esc(t('common.loading'))}</p></div>` : ''}
    </div>

    <!-- #1194 zero-touch enrollment keys (components/enrollment-keys-settings.js). Workspace admins; hidden otherwise. -->
    <div class="settings-section" id="enrollKeysCard" style="display:none"></div>

    ${canManageOrgSecurity ? `
    <div class="settings-section">
      <h3>${esc(t('settings.live_field.title'))} <span style="font-weight:400;color:var(--text-muted);font-size:12px">${esc(t('settings.beta'))}</span></h3>
      <div style="display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap">
        <div style="max-width:60ch;color:var(--text-muted);font-size:13px">
          ${esc(t('settings.live_field.desc'))}
        </div>
        <label style="display:flex;align-items:center;gap:8px">
          <input type="checkbox" id="liveFieldPatchToggle" ${liveFieldPatchOn ? 'checked' : ''}>
          <span>${esc(liveFieldPatchOn ? t('settings.on') : t('settings.off'))}</span>
        </label>
      </div>
    </div>` : ''}

    ${canManageOrgSecurity ? `
    <div class="settings-section">
      <h3>${esc(t('settings.documents'))}</h3>
      <div style="display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap">
        <div>
          <div style="font-weight:600">${esc(t('settings.pdf_res.title'))}</div>
          <div style="color:var(--text-muted);font-size:13px;max-width:56ch">
            ${esc(t('settings.pdf_res.desc'))}
          </div>
        </div>
        <select id="pdfMaxEdgeSelect" class="input" style="width:auto">
          <option value="1920">Full HD (1920 px)</option>
          <option value="2560">QHD (2560 px)</option>
          <option value="3840">4K (3840 px)</option>
        </select>
      </div>
    </div>` : ''}

    ${canManageOrgSecurity && (user.self_hosted === true || widgetIsolationDisabled) ? `
    <div class="settings-section">
      <h3>${esc(t('settings.security'))}</h3>
      <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:16px;flex-wrap:wrap">
        <div style="min-width:260px;flex:1">
          <div style="font-weight:600">${esc(t('settings.sandbox.title'))}</div>
          <div style="font-size:12px;color:var(--text-muted);margin-top:4px">
            ${esc(t('settings.sandbox.desc'))}
          </div>
        </div>
        <label style="display:flex;align-items:center;gap:8px;cursor:pointer;white-space:nowrap">
          <input type="checkbox" id="widgetSandboxIsolationToggle" ${widgetIsolationDisabled ? '' : 'checked'}>
          <span>${esc(widgetIsolationDisabled ? t('settings.sandbox.disabled') : t('settings.sandbox.enabled'))}</span>
        </label>
      </div>
    </div>
    ` : ''}

    ${isAdmin ? `
    <div class="settings-section">
      <h3>${t('settings.license')}</h3>
      <div id="licenseSection"><p style="color:var(--text-muted);font-size:13px">${t('settings.license_mit')}</p></div>
    </div>

    ${isSuperAdmin ? `
    <div class="settings-section" id="telemetrySection">
      <h3>${esc(t('settings.telemetry.title'))}</h3>
      <div id="telemetryBody"><p style="color:var(--text-muted);font-size:13px">${esc(t('common.loading'))}</p></div>
    </div>
    ` : ''}

    <div class="settings-section" id="supportAccessSection">
      <h3>${t('support.title')}</h3>
      <p style="color:var(--text-muted);font-size:12px;margin-bottom:12px">${t('support.desc')}</p>
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:12px">
        <button class="btn btn-primary btn-sm" id="supportRequestBtn">${t('support.request_btn')}</button>
        <span style="font-size:12px;color:var(--text-muted)">${t('support.request_hint')}</span>
      </div>
      <div id="supportRequestResult" style="display:none;margin-bottom:16px;padding:12px;border:1px solid var(--border);border-radius:var(--radius);background:var(--bg-secondary)">
        <p style="font-size:12px;color:var(--text-muted);margin:0 0 6px">${t('support.request_code_label')}</p>
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
          <code id="supportRequestCodeOut" style="font-size:20px;letter-spacing:2px;user-select:all"></code>
          <button class="btn btn-secondary btn-sm" id="supportRequestCopyBtn">${t('support.copy')}</button>
        </div>
        <p style="font-size:12px;color:var(--text-muted);margin:8px 0 0" id="supportRequestExpiry"></p>
      </div>
      <div id="supportStatus"><p style="color:var(--text-muted);font-size:13px">${t('settings.loading_users')}</p></div>
      <div id="supportIssuer" style="display:none;margin-top:20px;padding-top:16px;border-top:1px solid var(--border)">
        <h4 style="margin:0 0 4px">${t('support.issue_title')}</h4>
        <p style="color:var(--text-muted);font-size:12px;margin-bottom:12px">${t('support.issue_desc')}</p>
        <div style="display:flex;gap:8px;align-items:flex-end;flex-wrap:wrap;margin-bottom:12px">
          <div class="form-group" style="margin-bottom:0;min-width:220px">
            <label>${t('support.issue_code')}</label>
            <input type="text" id="supportRequestCode" class="input" placeholder="XXXX-XXXX-XXXX-XXXX" style="font-family:monospace;text-transform:uppercase">
          </div>
          <div class="form-group" style="margin-bottom:0;flex:1;min-width:160px">
            <label>${t('support.issue_org')}</label>
            <input type="text" id="supportOrg" class="input" placeholder="${esc(t('support.issue_org_placeholder'))}">
          </div>
          <div class="form-group" style="margin-bottom:0;width:90px">
            <label>${t('support.issue_hours')}</label>
            <input type="number" id="supportHours" class="input" value="4" min="1" max="72">
          </div>
          <div class="form-group" style="margin-bottom:0;flex:2;min-width:180px">
            <label>${t('support.issue_reason')}</label>
            <input type="text" id="supportReason" class="input" placeholder="${esc(t('support.issue_reason_placeholder'))}">
          </div>
          <button class="btn btn-primary btn-sm" id="generateSupportBtn">${t('support.issue_btn')}</button>
        </div>
        <div id="supportTokenResult" style="display:none">
          <p style="font-size:12px;color:var(--text-muted);margin:0 0 6px">${t('support.issue_result')}</p>
          <textarea id="supportTokenOutput" class="input" readonly rows="3" style="width:100%;font-family:monospace;font-size:11px"></textarea>
        </div>
      </div>
    </div>

    <!-- Every account on the server used to be listed and edited HERE as well as on the admin page:
         two copies of the same table (and of its escaping bugs). Instance-wide user management now
         lives only in the Platform area; Settings is about you and your organization. -->
    <div class="settings-section">
      <h3>${t('settings.platform_moved_title')}</h3>
      <p style="font-size:13px;color:var(--text-secondary);margin:0 0 12px">${t('settings.platform_moved_desc')}</p>
      <a class="btn btn-secondary btn-sm" href="#/platform/users">${t('settings.platform_moved_users')} &rarr;</a>
      <a class="btn btn-secondary btn-sm" href="#/platform/overview" style="margin-inline-start:6px">${t('settings.platform_moved_overview')} &rarr;</a>
    </div>
    ` : ''}

    ${canBrandWorkspace ? `
    <div class="settings-section" id="whiteLabelSection">
      <h3>${t('settings.white_label')}</h3>
      <div id="whiteLabelForm">
        <p style="color:var(--text-muted);font-size:12px;margin-bottom:16px">${t('settings.white_label_desc')}</p>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
          <div class="form-group"><label>${t('settings.brand_name')}</label><input type="text" id="wlBrandName" class="input" placeholder="ScreenTinker"></div>
          <div class="form-group"><label>${t('settings.logo_url')}</label><input type="text" id="wlLogoUrl" class="input" placeholder="https://..."></div>
          <div class="form-group"><label>${t('settings.primary_color')}</label><input type="color" id="wlPrimaryColor" class="input" value="#3B82F6"></div>
          <div class="form-group"><label>${t('settings.bg_color')}</label><input type="color" id="wlBgColor" class="input" value="#111827"></div>
          <div class="form-group"><label>${t('settings.custom_domain')}</label><input type="text" id="wlDomain" class="input" placeholder="signage.yourcompany.com"></div>
          <div class="form-group"><label>${t('settings.favicon_url')}</label><input type="text" id="wlFavicon" class="input" placeholder="https://..."></div>
        </div>
        <div class="form-group"><label>${t('settings.custom_css')}</label><textarea id="wlCustomCss" class="input" rows="3" style="font-family:monospace;font-size:12px" placeholder=":root { --accent: #ff6600; }"></textarea></div>
        <div class="form-group"><label style="display:flex;align-items:center;gap:8px"><input type="checkbox" id="wlHideBranding"> ${t('settings.hide_branding')}</label></div>
        <button class="btn btn-primary btn-sm" id="saveWhiteLabelBtn">${t('settings.save_branding')}</button>
        <button class="btn btn-secondary btn-sm" id="previewWhiteLabelBtn" style="margin-inline-start:8px">${t('settings.preview')}</button>
      </div>
    </div>
    ` : ''}

    <div class="settings-section">
      <h3>${t('settings.server_info')}</h3>
      <div class="info-grid">
        <div class="info-card">
          <div class="info-card-label">${t('settings.server_url')}</div>
          <div class="info-card-value small">${serverUrl}</div>
          <p style="font-size:11px;color:var(--text-muted);margin-top:4px">${t('settings.server_url_hint')}</p>
        </div>
        <div class="info-card">
          <div class="info-card-label">${t('settings.api_endpoint')}</div>
          <div class="info-card-value small">${serverUrl}/api</div>
        </div>
      </div>
    </div>

    <div class="settings-section">
      <h3>${t('settings.setup_guide')}</h3>
      <div style="color:var(--text-secondary);font-size:13px;line-height:1.8">
        <ol style="padding-inline-start:20px;list-style:decimal">
          <li>${t('settings.setup_step_1')}</li>
          <li>${t('settings.setup_step_2_prefix')} <code style="background:var(--bg-input);padding:2px 6px;border-radius:4px">${serverUrl}</code></li>
          <li>${t('settings.setup_step_3')}</li>
          <li>${t('settings.setup_step_4')}</li>
          <li>${t('settings.setup_step_5')}</li>
          <li>${t('settings.setup_step_6')}</li>
        </ol>
      </div>
    </div>

    <div class="settings-section" data-personal>
      <h3>${t('settings.your_data')}</h3>
      <p style="font-size:13px;color:var(--text-secondary);margin-bottom:12px">${t('settings.your_data_desc')}</p>
      ${canExportWorkspace ? `<p style="font-size:13px;color:var(--text-secondary);margin-bottom:12px">${esc(t('settings.export_workspace_desc', { name: user.current_workspace?.name || '' }))}</p>` : ''}
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
        <button class="btn btn-secondary btn-sm" id="exportDataBtn">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>
          </svg>
          ${t('settings.export_my_data')}
        </button>
        ${canExportWorkspace ? `<button class="btn btn-secondary btn-sm" id="exportWorkspaceBtn" title="${esc(t('settings.export_workspace_hint'))}">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>
          </svg>
          ${t('settings.export_workspace')}
        </button>` : ''}
        <label style="display:flex;align-items:center;gap:4px;font-size:12px;color:var(--text-secondary);cursor:pointer">
          <input type="checkbox" id="exportIncludeFiles"> ${t('settings.include_media_zip')}
        </label>
        <button class="btn btn-secondary btn-sm" id="importDataBtn">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/>
          </svg>
          ${t('settings.import_data')}
        </button>
        <input type="file" id="importFileInput" accept=".json,.zip" style="display:none">
      </div>
      <div id="importStatus" style="display:none;margin-top:12px;padding:12px;border-radius:var(--radius);font-size:13px"></div>
      <!-- 3.0 "Your data, provably": where data lives, what leaves, complete exports (views/privacy.js). -->
      <div style="margin-top:12px;display:flex;gap:8px;align-items:center;flex-wrap:wrap">
        <a class="btn btn-secondary btn-sm" href="#/privacy" id="privacyLink">${t('trust.settings_link')}</a>
        <span style="font-size:12px;color:var(--text-muted)">${t('trust.settings_link_desc')}</span>
      </div>
    </div>

    <!-- Self-service account deletion (components/delete-account.js). The public /delete-account page
         links here as #/settings?section=delete-account. -->
    <!-- Leaving an organization, or (its owner) handing it over and leaving (components/leave-organization.js). -->
    <div class="settings-section" id="leaveOrganizationsCard" data-personal>
      <h3>${t('org_leave.title')}</h3>
      <p style="font-size:13px;color:var(--text-secondary);margin-bottom:8px">${esc(t('orgov.what_is_org'))}</p>
      ${showOrgOverview(user) ? `<p style="font-size:13px;margin-bottom:12px"><a href="#/organizations">${esc(t('orgov.see_all'))}</a></p>` : ''}
      <div id="leaveOrganizationsBody"></div>
    </div>
    <div class="settings-section" id="deleteAccountCard" data-personal>
      <h3>${esc(t('account_delete.title'))}</h3>
      <div id="deleteAccountBody"></div>
    </div>

    <!-- Hosted AI credits (org-scoped). Hidden entirely when the server has no platform image
         provider configured, so a self-hosted install sees nothing new. -->
    <div class="settings-section" id="aiCreditsSection" style="display:none">
      <h3>${esc(t('settings.credits.title'))}</h3>
      <div id="aiCreditsBody"><p style="color:var(--text-muted);font-size:13px">${esc(t('common.loading'))}</p></div>
    </div>

    <div class="settings-section" data-personal>
      <h3>${t('settings.about')}</h3>
      <div style="color:var(--text-secondary);font-size:13px">
        <p><strong id="aboutBrandName">${esc(window.__ST_BRAND_NAME || 'ScreenTinker')}</strong>${appVersion ? ` v${esc(appVersion)}` : ''}</p>
        <p style="margin-top:4px">${t('settings.about_tagline')}</p>
        ${user.self_hosted ? `<p style="margin-top:8px"><a href="${SPONSOR_URL}" target="_blank" rel="noopener" style="color:var(--accent)">&#9829; ${t('sponsor.about_link')}</a></p>` : ''}
        <!-- The permanent home for the release notes the dashboard panel links to. Populated
             after render because it is a fetch, and About must not wait on one. -->
        <div id="whatsNewHistory"></div>
        <p style="margin-top:12px">
          <a href="/legal/terms.html" target="_blank" style="color:var(--accent);font-size:12px">${t('auth.terms')}</a>
          &nbsp;&middot;&nbsp;
          <a href="/legal/privacy.html" target="_blank" style="color:var(--accent);font-size:12px">${t('auth.privacy')}</a>
          &nbsp;&middot;&nbsp;
          <a href="/legal/third-party.html" target="_blank" style="color:var(--accent);font-size:12px">${t('settings.third_party_licenses')}</a>
        </p>
      </div>
    </div>
  </div>`;

  // What's new, in the place someone goes looking for it. Every version, not just the current
  // one, so an install catching up across several upgrades can read the lot.
  whatsNew.fetchNotes()
    .then((notes) => { if (notes) whatsNew.renderHistory(document.getElementById('whatsNewHistory'), notes); })
    .catch(() => { /* About must render with or without it */ });

  loadAiCredits();

  if (canBrandWorkspace) loadWhiteLabel();
  if (isAdmin) {
    loadTelemetry();

    loadSupportAccess();
  }

  // Hosted AI credits: balance, what is included this month, usage by model, and pack purchase.
  async function loadAiCredits() {
    const section = document.getElementById('aiCreditsSection');
    const body = document.getElementById('aiCreditsBody');
    if (!section || !body) return;
    let st, use;
    try { [st, use] = await Promise.all([api.aiHostedStatus(), api.aiHostedUsage()]); } catch { return; }
    if (!st || !st.enabled) return;   // hosted AI off: the BYO path is unchanged and nothing shows
    section.style.display = '';
    const q = new URLSearchParams((location.hash.split('?')[1]) || '');
    const banner = q.get('credits') === 'success'
      ? `<p style="color:var(--success, #22c55e);font-size:13px">${esc(t('settings.credits.paid'))}</p>`
      : q.get('credits') === 'cancelled' ? `<p style="color:var(--text-muted);font-size:13px">${esc(t('settings.credits.cancelled'))}</p>` : '';
    const rows = (use.usage || []).map((u) => `<tr><td>${esc(formatRow({ ...u, credits: u.credits, charge_usd: u.credits / 100 }).split(' · ').slice(0, 2).join(' · '))}</td><td>${esc(String(u.images))}</td><td>${esc(String(u.credits))}</td><td>${esc(usd(u.credits / 100))}</td></tr>`).join('');
    const buy = st.can_buy
      ? (st.checkout_available
        ? `<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px">${st.packs.map((p) => `<button class="btn btn-secondary btn-sm" data-pack="${esc(p.id)}">${esc(t('settings.credits.buy', { credits: p.credits.toLocaleString(), price: usd(p.usd) }))}</button>`).join('')}</div>`
        : `<p style="font-size:12px;color:var(--text-muted);margin-top:12px">${esc(t('settings.credits.no_checkout'))}</p>`)
      : `<p style="font-size:12px;color:var(--text-muted);margin-top:12px">${esc(t('settings.credits.ask_admin'))}</p>`;
    body.innerHTML = `${banner}
      <p style="color:var(--text-muted);font-size:12px;margin-bottom:12px">${esc(t('settings.credits.desc'))}</p>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:12px;margin-bottom:12px">
        <div><div style="font-size:11px;color:var(--text-muted)">${esc(t('settings.credits.balance'))}</div><div style="font-size:20px;font-weight:600">${esc(String(st.balance))}</div></div>
        <div><div style="font-size:11px;color:var(--text-muted)">${esc(t('settings.credits.included', { period: st.period }))}</div><div style="font-size:20px;font-weight:600">${esc(String(st.included_remaining))} <span style="font-size:12px;font-weight:400;color:var(--text-muted)">${esc(t('settings.credits.of', { n: st.included_this_month }))}</span></div></div>
        <div><div style="font-size:11px;color:var(--text-muted)">${esc(t('settings.credits.purchased'))}</div><div style="font-size:20px;font-weight:600">${esc(String(st.purchased_remaining))}</div></div>
      </div>
      <p style="font-weight:500;margin:12px 0 6px">${esc(t('settings.credits.usage'))}</p>
      ${rows ? `<div class="table-wrap"><table class="corp-table"><thead><tr><th>${esc(t('settings.credits.col_model'))}</th><th>${esc(t('settings.credits.col_images'))}</th><th>${esc(t('settings.credits.col_credits'))}</th><th>${esc(t('settings.credits.col_cost'))}</th></tr></thead><tbody>${rows}</tbody></table></div>`
        : `<p style="color:var(--text-muted);font-size:13px">${esc(t('settings.credits.none'))}</p>`}
      ${buy}
      ${st.rate_card ? `<p style="font-size:11px;margin-top:12px;color:${st.rate_card.stale ? 'var(--danger, #e05252)' : 'var(--text-muted)'}">${esc(st.rate_card.stale ? t('settings.credits.rate_card_stale', { date: st.rate_card.verified_at, days: st.rate_card.age_days }) : t('settings.credits.rate_card', { date: st.rate_card.verified_at, days: st.rate_card.age_days }))}</p>` : ''}`;
    body.querySelectorAll('[data-pack]').forEach((b) => b.addEventListener('click', () => buyPack(b.dataset.pack)));
  }

  // Support access (server/lib/support-access). The customer half — request code, open requests,
  // live sessions with a Revoke — renders for every admin. The issuer half (the token generator)
  // only appears when the server says can_issue, i.e. it holds the signing key: a self-hosted
  // install never sees it.
  async function loadSupportAccess() {
    const box = document.getElementById('supportStatus');
    if (!box) return;
    const fmt = (s) => (s ? new Date(s * 1000).toLocaleString() : '—');
    let st;
    try { st = await api.get('/auth/support/status'); } catch (err) { box.innerHTML = `<p style="color:var(--danger);font-size:13px">${esc(err.message)}</p>`; return; }

    const grants = st.grants.map((g) => `
      <tr>
        <td>${esc(g.org || '')}${g.issued_by ? `<div style="font-size:11px;color:var(--text-muted)">${esc(g.issued_by)}</div>` : ''}</td>
        <td style="font-size:12px">${esc(g.reason || '')}</td>
        <td style="font-size:12px">${g.first_used_at ? fmt(g.first_used_at) : `<span style="color:var(--text-muted)">${t('support.not_yet_used')}</span>`}${g.source_ip ? `<div style="font-size:11px;color:var(--text-muted)">${esc(g.source_ip)}</div>` : ''}</td>
        <td style="font-size:12px">${fmt(g.expires_at)}</td>
        <td><button class="btn btn-danger btn-sm" data-revoke="${esc(g.jti)}">${t('support.revoke')}</button></td>
      </tr>`).join('');
    const requests = st.requests.map((r) => `
      <tr>
        <td><code>${esc(r.code)}</code></td>
        <td style="font-size:12px">${esc(r.requested_by || '')}${r.note ? `<div style="font-size:11px;color:var(--text-muted)">${esc(r.note)}</div>` : ''}</td>
        <td style="font-size:12px">${fmt(r.expires_at)}</td>
        <td><button class="btn btn-secondary btn-sm" data-cancel="${esc(r.code)}">${t('support.cancel_request')}</button></td>
      </tr>`).join('');

    box.innerHTML = `
      <p style="font-weight:500;margin:12px 0 6px">${t('support.sessions_title')}</p>
      ${st.grants.length ? `<div class="table-wrap"><table class="corp-table"><thead><tr><th>${t('support.col_org')}</th><th>${t('support.col_reason')}</th><th>${t('support.col_first_used')}</th><th>${t('support.col_expires')}</th><th></th></tr></thead><tbody>${grants}</tbody></table></div>`
        : `<p style="color:var(--text-muted);font-size:13px">${t('support.no_sessions')}</p>`}
      ${st.requests.length ? `<p style="font-weight:500;margin:16px 0 6px">${t('support.requests_title')}</p>
        <div class="table-wrap"><table class="corp-table"><thead><tr><th>${t('support.col_code')}</th><th>${t('support.col_requested_by')}</th><th>${t('support.col_expires')}</th><th></th></tr></thead><tbody>${requests}</tbody></table></div>` : ''}`;

    box.querySelectorAll('[data-revoke]').forEach((b) => b.addEventListener('click', async () => {
      try { await api.delete(`/auth/support/grant/${encodeURIComponent(b.dataset.revoke)}`); showToast(t('support.toast_revoked'), 'success'); loadSupportAccess(); }
      catch (err) { showToast(err.message, 'error'); }
    }));
    box.querySelectorAll('[data-cancel]').forEach((b) => b.addEventListener('click', async () => {
      try { await api.delete(`/auth/support/request/${encodeURIComponent(b.dataset.cancel)}`); loadSupportAccess(); }
      catch (err) { showToast(err.message, 'error'); }
    }));

    const issuer = document.getElementById('supportIssuer');
    if (issuer) issuer.style.display = st.can_issue ? 'block' : 'none';
    const hours = document.getElementById('supportHours');
    if (hours && st.max_hours) hours.max = st.max_hours;
  }

  document.getElementById('supportRequestBtn')?.addEventListener('click', async () => {
    try {
      const r = await api.post('/auth/support/request', {});
      document.getElementById('supportRequestCodeOut').textContent = r.code;
      document.getElementById('supportRequestExpiry').textContent = t('support.request_expires', { hours: r.ttl_hours });
      document.getElementById('supportRequestResult').style.display = 'block';
      loadSupportAccess();
    } catch (err) { showToast(err.message, 'error'); }
  });
  document.getElementById('supportRequestCopyBtn')?.addEventListener('click', async () => {
    const code = document.getElementById('supportRequestCodeOut').textContent;
    try { await navigator.clipboard.writeText(code); showToast(t('support.toast_copied'), 'success'); } catch { /* selection fallback: the code is user-select:all */ }
  });

  // Issuer side (only rendered when the server holds the signing key).
  document.getElementById('supportTokenOutput')?.addEventListener('click', (e) => e.currentTarget.select());
  document.getElementById('generateSupportBtn')?.addEventListener('click', async () => {
    const request_code = document.getElementById('supportRequestCode').value.trim();
    const org = document.getElementById('supportOrg').value.trim() || 'Customer';
    const hours = parseInt(document.getElementById('supportHours').value, 10) || 4;
    const reason = document.getElementById('supportReason').value.trim();
    if (!request_code) { showToast(t('support.issue_code_required'), 'error'); return; }
    try {
      const data = await api.post('/auth/support/generate', { request_code, org, hours, reason });
      document.getElementById('supportTokenOutput').value = data.token;
      document.getElementById('supportTokenResult').style.display = 'block';
      showToast(t('settings.toast.support_token_generated', { hours }), 'success');
    } catch (err) { showToast(err.message, 'error'); }
  });

  // Export data handler
  mountThemePicker(document.getElementById('appearanceBody'));
  mountLeaveOrganizations(document.getElementById('leaveOrganizationsBody'));
  mountDeleteAccountCard(document.getElementById('deleteAccountBody'));
  mountEmailChange(document.getElementById('emailChangeBody'));
  if (new URLSearchParams(window.location.hash.split('?')[1] || '').get('section') === 'delete-account') {
    document.getElementById('deleteAccountCard')?.scrollIntoView({ block: 'start' });
  }

  document.getElementById('exportDataBtn')?.addEventListener('click', async () => {
    const includeFiles = document.getElementById('exportIncludeFiles')?.checked;
    // GHSA-rvxj: never the session token in the URL. A single-use, 60-second ticket fetched with the
    // header; the browser then downloads straight to disk (no blob held in memory).
    try {
      const { ticket } = await api.post('/status/export-ticket', {});
      window.location.href = `/api/status/export?ticket=${encodeURIComponent(ticket)}${includeFiles ? '&include_files=true' : ''}`;
    } catch (err) {
      showToast(err.message || String(err), 'error');
    }
  });

  document.getElementById('exportWorkspaceBtn')?.addEventListener('click', async () => {
    const includeFiles = document.getElementById('exportIncludeFiles')?.checked;
    try {
      const { ticket } = await api.post('/status/export-ticket', {});
      window.location.href = `/api/status/export?scope=workspace&ticket=${encodeURIComponent(ticket)}${includeFiles ? '&include_files=true' : ''}`;
    } catch (err) {
      showToast(err.message || String(err), 'error');
    }
  });

  // Import data handler
  document.getElementById('importDataBtn')?.addEventListener('click', () => {
    document.getElementById('importFileInput').click();
  });
  document.getElementById('importFileInput')?.addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const isZip = file.name.endsWith('.zip') || file.type === 'application/zip';
    const statusEl = document.getElementById('importStatus');
    statusEl.style.display = 'block';
    statusEl.style.background = 'var(--bg-secondary)';
    statusEl.style.border = '1px solid var(--border)';
    statusEl.style.color = 'var(--text-secondary)';
    statusEl.textContent = t('settings.import.reading_file');
    try {
      let data;
      if (isZip) {
        // For ZIP, show basic info and skip preview parsing
        data = { format: 'screentinker-export-v1', _isZip: true };
        statusEl.innerHTML = `${t('settings.import.zip_detected', { name: esc(file.name), size: (file.size / 1048576).toFixed(1) })}<br><br><button class="btn btn-primary btn-sm" id="confirmImportBtn">${t('settings.import.confirm')}</button> <button class="btn btn-secondary btn-sm" id="cancelImportBtn">${t('common.cancel')}</button>`;
      } else {
        const text = await file.text();
        data = JSON.parse(text);
        if (!data.format || !data.format.startsWith('screentinker-export')) {
          statusEl.style.color = 'var(--danger)';
          statusEl.textContent = t('settings.import.invalid_file');
          return;
        }
        const summary = [
          data.devices?.length ? t('settings.import.summary_devices', { n: data.devices.length }) : null,
          data.content?.length ? t('settings.import.summary_content', { n: data.content.length }) : null,
          data.widgets?.length ? t('settings.import.summary_widgets', { n: data.widgets.length }) : null,
          data.layouts?.length ? t('settings.import.summary_layouts', { n: data.layouts.length }) : null,
          data.schedules?.length ? t('settings.import.summary_schedules', { n: data.schedules.length }) : null,
          data.video_walls?.length ? t('settings.import.summary_walls', { n: data.video_walls.length }) : null,
          data.kiosk_pages?.length ? t('settings.import.summary_kiosk', { n: data.kiosk_pages.length }) : null,
        ].filter(Boolean).join(', ');
        statusEl.innerHTML = `${t('settings.import.found_summary', { summary: esc(summary) || t('settings.import.empty_export'), email: esc(data.user?.email) || t('common.unknown'), date: esc(data.exported_at?.split('T')[0]) || t('common.unknown') })}<br><br><button class="btn btn-primary btn-sm" id="confirmImportBtn">${t('settings.import.confirm')}</button> <button class="btn btn-secondary btn-sm" id="cancelImportBtn">${t('common.cancel')}</button>`;
      }
      document.getElementById('cancelImportBtn').onclick = () => { statusEl.style.display = 'none'; e.target.value = ''; };
      document.getElementById('confirmImportBtn').onclick = async () => {
        statusEl.innerHTML = isZip ? t('settings.import.uploading_zip') : t('settings.import.importing');
        try {
          const token = localStorage.getItem('token');
          let res;
          if (isZip) {
            const formData = new FormData();
            formData.append('file', file);
            res = await fetch('/api/status/import', {
              method: 'POST',
              headers: { Authorization: `Bearer ${token}` },
              body: formData,
            });
          } else {
            res = await fetch('/api/status/import', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
              body: JSON.stringify(data),
            });
          }
          const result = await res.json();
          if (res.ok) {
            const imported = Object.entries(result.stats).filter(([k,v]) => v > 0 && k !== 'files_restored').map(([k,v]) => `${v} ${k}`).join(', ');
            statusEl.style.color = 'var(--success)';
            let html = t('settings.import.complete', { imported });
            // QA verify-2: imported screens wait for a player. There is no code to type on a player
            // (every player makes its own); a new player takes one's place from Add screen.
            if (result.device_pairings?.length) {
              html += `<br><br><strong>${esc(t('settings.import.pairing_codes_title'))}</strong><ul style="margin:8px 0;font-size:12px">` +
                result.device_pairings.map(d => `<li>${esc(d.name)}</li>`).join('') +
                `</ul>${esc(t('settings.import.pairing_codes_hint'))}`;
            }
            // The notes quote the file (schedule titles), so they are text.
            html += `<br><br>${(result.notes || []).map(n => '&bull; ' + esc(n)).join('<br>')}`;
            statusEl.innerHTML = html;
            showToast(t('settings.toast.import_success'), 'success');
          } else {
            statusEl.style.color = 'var(--danger)';
            statusEl.textContent = result.error || t('settings.import.failed');
          }
        } catch (err) {
          statusEl.style.color = 'var(--danger)';
          statusEl.textContent = t('settings.import.failed_with_error', { error: err.message });
        }
        e.target.value = '';
      };
    } catch (err) {
      statusEl.style.color = 'var(--danger)';
      statusEl.textContent = t('settings.import.read_failed', { error: err.message });
    }
  });

  // setLanguage dispatches hashchange so the router re-renders the current view (including this
  // settings page) with new strings, no refresh needed. A mouse pick applies at once; the keyboard
  // applies on Enter or on leaving the select (ui4-5), and focus comes back to the new select.
  const langSelect = document.getElementById('langSelect');
  if (langSelect) bindLanguagePicker(langSelect, (lang) => { refocusAfterRedraw('langSelect'); applyLanguage(lang); }, { applyOnBlur: true });

  // API Tokens — available to every user (manages their own, workspace-scoped).
  const fmtTokenDate = (ts) => {
    if (!ts) return '';
    try { return new Date(ts * 1000).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }); }
    catch { return String(ts); }
  };
  const scopeLabel = (s) => ({
    read: t('apitoken.scope_read'),
    write: t('apitoken.scope_write'),
    full: t('apitoken.scope_full'),
    agency: t('apitoken.scope_agency'),
  }[s] || s);

  /*
   * fresh7-1: every API token of the organization's workspaces, for its owner and admins. A token is
   * listed above only to its creator, so one made by someone who has left was invisible here.
   * Read and revoke only (routes/org-ownership.js GET/DELETE /api/organizations/:id/tokens).
   */
  async function loadOrgTokens() {
    const el = document.getElementById('orgTokenList');
    const orgIdForTokens = user.current_organization?.id;
    if (!el || !orgIdForTokens) return;
    let r;
    try { r = await api.getOrgTokens(orgIdForTokens); } catch (err) { el.innerHTML = `<p style="color:var(--text-muted);font-size:13px">${esc(err.message)}</p>`; return; }
    const toks = (r && r.tokens) || [];
    if (!toks.length) { el.innerHTML = `<p style="color:var(--text-muted);font-size:13px">${esc(t('apitoken.org_none'))}</p>`; return; }
    const statusText = (s) => ({ active: t('apitoken.status_active'), stopped: t('apitoken.status_stopped'), revoked: t('apitoken.revoked') }[s] || s);
    el.innerHTML = `
      <div class="table-wrap">
      <table style="width:100%;border-collapse:collapse;font-size:13px;min-width:640px">
        <thead><tr style="border-bottom:1px solid var(--border);text-align:start">
          ${['col_token', 'col_name', 'col_workspace', 'col_created_by', 'col_last_used', 'col_status'].map((k) => `<th style="padding:8px 12px;color:var(--text-muted);font-weight:500">${esc(t('apitoken.' + k))}</th>`).join('')}
          <th></th></tr></thead>
        <tbody>
          ${toks.map((tok) => `
            <tr style="border-bottom:1px solid var(--border)${tok.status === 'revoked' ? ';opacity:0.55' : ''}">
              <td style="padding:10px 12px;font-family:monospace">${esc(tok.prefix || '')}&hellip;</td>
              <td style="padding:10px 12px">${esc(tok.name || '')}<div style="font-size:11px;color:var(--text-muted)">${esc(scopeLabel(tok.scope))}</div></td>
              <td style="padding:10px 12px">${esc(tok.workspace?.name || '')}</td>
              <td style="padding:10px 12px">${esc(tok.created_by ? (tok.created_by.name || tok.created_by.email) : t('apitoken.creator_gone'))}</td>
              <td style="padding:10px 12px">${tok.last_used_at ? esc(fmtTokenDate(tok.last_used_at)) : esc(t('apitoken.never'))}</td>
              <td style="padding:10px 12px${tok.status === 'stopped' ? ';color:var(--danger)' : ''}" ${tok.status === 'stopped' ? `title="${esc(t('apitoken.status_stopped_hint'))}"` : ''}>${esc(statusText(tok.status))}</td>
              <td style="padding:10px 12px;text-align:end">${tok.status === 'revoked' ? '' : `<button class="btn btn-secondary btn-sm org-revoke-token-btn" data-id="${esc(String(tok.id))}">${esc(t('apitoken.revoke'))}</button>`}</td>
            </tr>`).join('')}
        </tbody>
      </table>
      </div>`;
    el.querySelectorAll('.org-revoke-token-btn').forEach((btn) => btn.addEventListener('click', async () => {
      if (!(await confirmDialog({ message: t('apitoken.org_revoke_confirm'), danger: true }))) return;
      try {
        await api.revokeOrgToken(orgIdForTokens, btn.dataset.id);
        showToast(t('apitoken.revoked_toast'), 'success');
        loadOrgTokens(); loadTokens();
      } catch (err) { showToast(err.message, 'error'); }
    }));
  }

  async function loadTokens() {
    const el = document.getElementById('tokenList');
    if (!el) return;
    const tokens = await api.getTokens().catch(() => []);
    if (!tokens.length) {
      el.innerHTML = `<p style="color:var(--text-muted);font-size:13px">${t('apitoken.none')}</p>`;
      return;
    }
    el.innerHTML = `
      <div class="table-wrap">
      <table style="width:100%;border-collapse:collapse;font-size:13px;min-width:560px">
        <thead>
          <tr style="border-bottom:1px solid var(--border);text-align:start">
            <th style="padding:8px 12px;color:var(--text-muted);font-weight:500">${t('apitoken.col_token')}</th>
            <th style="padding:8px 12px;color:var(--text-muted);font-weight:500">${t('apitoken.col_name')}</th>
            <th style="padding:8px 12px;color:var(--text-muted);font-weight:500">${t('apitoken.col_scope')}</th>
            <th style="padding:8px 12px;color:var(--text-muted);font-weight:500">${t('apitoken.col_created')}</th>
            <th style="padding:8px 12px;color:var(--text-muted);font-weight:500">${t('apitoken.col_last_used')}</th>
            <th style="padding:8px 12px;color:var(--text-muted);font-weight:500"></th>
          </tr>
        </thead>
        <tbody>
          ${tokens.map(tok => `
            <tr style="border-bottom:1px solid var(--border)${tok.revoked_at ? ';opacity:0.55' : ''}">
              <td style="padding:10px 12px;font-family:monospace">${esc(tok.prefix)}&hellip;</td>
              <td style="padding:10px 12px">${esc(tok.name || '')}</td>
              <td style="padding:10px 12px">${esc(scopeLabel(tok.scope))}${
                tok.scope === 'agency' && Array.isArray(tok.targets)
                  ? `<div style="font-size:11px;color:var(--text-muted);margin-top:2px">${t('apitoken.targets_label')} ${tok.targets.length ? tok.targets.map(p => esc(p.name)).join(', ') : '—'}${tok.auto_publish ? ' · ' + esc(t('apitoken.auto_publish_on')) : ''}</div><div style="font-size:11px;color:var(--text-muted);margin-top:2px">${t('apitoken.folder_label')} ${tok.upload_folder ? esc(tok.upload_folder) : esc(t('apitoken.folder_root'))}</div>`
                  : ''}</td>
              <td style="padding:10px 12px">${esc(fmtTokenDate(tok.created_at))}</td>
              <td style="padding:10px 12px">${tok.last_used_at ? esc(fmtTokenDate(tok.last_used_at)) : t('apitoken.never')}</td>
              <td style="padding:10px 12px;white-space:nowrap;text-align:end">
                ${tok.revoked_at
                  ? `<span style="color:var(--text-muted);font-size:12px">${t('apitoken.revoked')}</span>`
                  : `${tok.scope === 'agency' ? `<button class="btn btn-secondary btn-sm edit-targets-btn" data-id="${esc(String(tok.id))}" data-targets="${esc((tok.targets || []).map(p => p.id).join(','))}">${t('apitoken.edit_targets')}</button> <button class="btn btn-secondary btn-sm edit-folder-btn" data-id="${esc(String(tok.id))}" data-folder="${esc(String(tok.upload_folder_id || ''))}">${t('apitoken.edit_folder')}</button> ` : ''}<button class="btn btn-secondary btn-sm revoke-token-btn" data-id="${esc(String(tok.id))}">${t('apitoken.revoke')}</button>`}
              </td>
            </tr>
          `).join('')}
        </tbody>
      </table>
      </div>
    `;

    el.querySelectorAll('.revoke-token-btn').forEach(btn => {
      btn.addEventListener('click', async () => {
        if (!(await confirmDialog({ message: t('apitoken.revoke_confirm'), danger: true }))) return;
        try {
          await api.revokeToken(btn.dataset.id);
          showToast(t('apitoken.revoked_toast'), 'success');
          loadTokens();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });

    // #73: edit an agency token's playlist designations -> PUT /:id/targets (atomic re-designate).
    el.querySelectorAll('.edit-targets-btn').forEach(btn => btn.addEventListener('click', async () => {
      const id = btn.dataset.id;
      const current = new Set((btn.dataset.targets || '').split(',').filter(Boolean));
      const panel = document.getElementById('tokenEditPanel');
      const pls = await api.getPlaylists().catch(() => []);
      panel.style.display = 'block';
      panel.innerHTML = `
        <div style="border:1px solid var(--accent);border-radius:var(--radius);padding:16px;margin-top:12px">
          <h4 style="font-size:14px;margin-bottom:8px">${t('apitoken.edit_targets')}</h4>
          <div style="display:flex;flex-direction:column;gap:6px;max-height:200px;overflow:auto;margin-bottom:12px">
            ${pls.length
              ? pls.map(p => p.zoned
                  ? `<label style="display:flex;gap:8px;align-items:center;font-size:13px;opacity:.5"><input type="checkbox" disabled> ${esc(p.name)} <span style="font-size:11px;color:var(--text-muted)">— ${esc(t('apitoken.zoned_playlist_reason'))}</span></label>`
                  : `<label style="display:flex;gap:8px;align-items:center;font-size:13px"><input type="checkbox" class="edit-pl" value="${esc(String(p.id))}"${current.has(String(p.id)) ? ' checked' : ''}> ${esc(p.name)}</label>`).join('')
              : `<p style="color:var(--text-muted);font-size:12px">${t('apitoken.agency_no_playlists')}</p>`}
          </div>
          <button class="btn btn-primary btn-sm" id="saveTargetsBtn">${t('common.save')}</button>
          <button class="btn btn-secondary btn-sm" id="cancelTargetsBtn">${t('common.cancel')}</button>
        </div>`;
      document.getElementById('saveTargetsBtn').onclick = async () => {
        const ids = [...panel.querySelectorAll('.edit-pl:checked')].map(c => c.value);
        if (!ids.length) return showToast(t('apitoken.agency_needs_playlists'), 'error');
        try {
          await api.setTokenTargets(id, ids);
          showToast(t('apitoken.targets_updated'), 'success');
          panel.style.display = 'none';
          loadTokens();
        } catch (err) { showToast(err.message, 'error'); }
      };
      document.getElementById('cancelTargetsBtn').onclick = () => { panel.style.display = 'none'; };
    }));

    // #158: rebind an agency token's upload folder -> PUT /:id/upload-folder (null = root).
    el.querySelectorAll('.edit-folder-btn').forEach(btn => btn.addEventListener('click', async () => {
      const id = btn.dataset.id;
      const current = btn.dataset.folder || '';
      const panel = document.getElementById('tokenEditPanel');
      const folders = await api.getFolders().catch(() => []);
      panel.style.display = 'block';
      panel.innerHTML = `
        <div style="border:1px solid var(--accent);border-radius:var(--radius);padding:16px;margin-top:12px">
          <h4 style="font-size:14px;margin-bottom:8px">${t('apitoken.edit_folder')}</h4>
          <p style="color:var(--text-muted);font-size:12px;margin-bottom:8px">${t('apitoken.agency_folder_hint')}</p>
          <select id="rebindFolder" class="input" style="width:100%;margin-bottom:12px">
            <option value="">${t('apitoken.folder_root')}</option>
            ${folders.map(f => `<option value="${esc(String(f.id))}"${String(f.id) === current ? ' selected' : ''}>${esc(f.name)}</option>`).join('')}
          </select>
          <button class="btn btn-primary btn-sm" id="saveFolderBtn">${t('common.save')}</button>
          <button class="btn btn-secondary btn-sm" id="cancelFolderBtn">${t('common.cancel')}</button>
        </div>`;
      document.getElementById('saveFolderBtn').onclick = async () => {
        try {
          await api.setTokenUploadFolder(id, document.getElementById('rebindFolder').value || null);
          showToast(t('apitoken.folder_updated'), 'success');
          panel.style.display = 'none';
          loadTokens();
        } catch (err) { showToast(err.message, 'error'); }
      };
      document.getElementById('cancelFolderBtn').onclick = () => { panel.style.display = 'none'; };
    }));
  }

  // ==================== Two-factor authentication (#100) ====================
  // Drives the merged TOTP backend (/api/auth/totp/*). Re-renders #twoFactorBlock
  // for each state: SSO note / disabled+enroll / recovery-codes / enabled+manage.
  /*
   * Sign-in method: password OR one instance-wide provider, never both.
   *
   * The warning on the link button is the whole UX: the local password is DELETED, not kept as a
   * fallback, and someone who does not read that will think they gained a second way in. Unlink
   * asks for the new password up front for the same reason — the account must never sit between
   * credentials.
   *
   * Only instance-wide providers appear. An organization's provider is chosen by a customer and
   * must not be attachable to a platform account; the server refuses it too.
   */
  /*
   * Install statistics. Shows the ACTUAL payload rather than a description of it — the whole
   * proposition is "you can check instead of trusting us", and the code is public, so a sentence
   * that didn't match the bytes would be found. Also shows what was last really sent.
   */
  async function loadTelemetry() {
    const box = document.getElementById('telemetryBody');
    if (!box) return;
    let info;
    try { info = await api.adminGetTelemetry(); }
    catch { box.innerHTML = `<p style="color:var(--text-muted);font-size:13px">${esc(t('settings.telemetry.unavailable'))}</p>`; return; }

    const on = info.state === 'on';
    const sent = info.last_report
      ? t('settings.telemetry.last_sent', { when: new Date(info.last_report.at * 1000).toLocaleString() })
      : t('settings.telemetry.nothing_sent');

    // A blocked outbound connection is the normal failure on a self-hosted box, and it is
    // otherwise invisible — the operator just sees nothing arriving. Name the failure and the
    // host, so the fix is "allow this in the firewall" rather than "guess".
    const failed = on && info.last_error;
    const why = failed
      ? ({ network: t('settings.telemetry.why_network'),
           timeout: t('settings.telemetry.why_timeout') }[info.last_error.reason]
         || t('settings.telemetry.why_replied', { reason: info.last_error.reason }))
      : '';

    box.innerHTML = `
      <p style="color:var(--text-muted);font-size:13px;margin-bottom:12px">
        ${esc(t('settings.telemetry.intro'))}
      </p>
      <label style="display:flex;align-items:center;gap:8px;margin-bottom:12px">
        <input type="checkbox" id="telemetryToggle" ${on ? 'checked' : ''}>
        ${esc(t('settings.telemetry.share'))}
      </label>
      <p style="color:var(--text-muted);font-size:12px;margin-bottom:6px">
        ${esc(t('settings.telemetry.payload'))}
      </p>
      <pre style="background:var(--bg-input,rgba(0,0,0,.2));padding:10px;border-radius:var(--radius);font-size:12px;overflow-x:auto;margin-bottom:8px">${esc(JSON.stringify(info.payload, null, 2))}</pre>
      <p style="color:var(--text-muted);font-size:12px;margin-bottom:${info.extra_endpoint ? '4' : '8'}px">
        ${esc(on ? t('settings.telemetry.sent_to') : t('settings.telemetry.sent_to_when_on'))}
        <code style="font-size:11px">${esc(info.endpoint || '')}</code>. ${esc(t('settings.telemetry.firewall'))}
      </p>
      ${info.extra_endpoint ? `
      <p style="color:var(--text-muted);font-size:12px;margin-bottom:8px">
        ${esc(t('settings.telemetry.extra_1'))}
        <code style="font-size:11px">${esc(info.extra_endpoint)}</code>, ${esc(t('settings.telemetry.extra_2'))}
        <code style="font-size:11px">TELEMETRY_EXTRA_ENDPOINT</code>. ${esc(t('settings.telemetry.extra_3'))}
      </p>` : ''}
      ${failed ? `
      <p style="font-size:12px;color:var(--danger);margin-bottom:8px">
        ${esc(t('settings.telemetry.failed', { when: new Date(info.last_error.at * 1000).toLocaleString(), why }))}
      </p>` : ''}
      <p style="color:var(--text-muted);font-size:12px">
        ${esc(t('settings.telemetry.privacy'))} ${esc(sent)}
      </p>
    `;

    document.getElementById('telemetryToggle')?.addEventListener('change', async (e) => {
      const enabled = e.target.checked;
      try {
        // Turning it on sends immediately, so a blocked firewall is reported here and now rather
        // than failing quietly tonight — say so plainly instead of a cheerful success toast.
        const r = await api.adminSetTelemetry(enabled);
        if (!enabled) showToast(t('settings.telemetry.off_toast'), 'success');
        else if (r.first_report && r.first_report.sent) showToast(t('settings.telemetry.shared_toast'), 'success');
        else showToast(t('settings.telemetry.first_failed_toast'), 'error');
        loadTelemetry();
      } catch {
        e.target.checked = !enabled;
        showToast(t('settings.save_setting_failed'), 'error');
      }
    });
  }

  async function loadSsoLink() {
    const block = document.getElementById('ssoLinkBlock');
    if (!block) return;
    const head = `<h4 style="font-size:14px;margin-bottom:8px">${t('settings.signin_method')}</h4>`;
    const muted = 'color:var(--text-muted);font-size:12px';
    const paint = (inner) => { block.innerHTML = head + inner; };

    let me;
    try { me = await api.getMe(); }
    catch (e) { paint(`<p style="${muted}">${esc(e.message)}</p>`); return; }

    // The page may have been left while this was loading: draw nothing into a detached card.
    if (!document.contains(block)) return;

    let providers = [];
    try {
      const res = await fetch('/api/auth/providers');
      if (res.ok) providers = (await res.json()).providers || [];
    } catch { /* offline: fall through to the no-providers copy */ }
    if (!document.contains(block)) return;

    if (me.auth_provider && me.auth_provider !== 'local') {
      const name = providers.find((p) => p.slug === me.auth_provider)?.name || me.auth_provider;
      paint(`
        <p style="${muted};margin-bottom:12px">${t('settings.signin_linked', { provider: esc(name) })}</p>
        <div id="unlinkForm" style="display:none;margin-bottom:12px">
          <p style="${muted};margin-bottom:8px">${t('settings.signin_unlink_desc')}</p>
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px">
            <div class="form-group"><label>${t('settings.new_password')}</label><input type="password" id="unlinkPw" class="input" autocomplete="new-password"></div>
            <div class="form-group"><label>${t('settings.confirm_new_password')}</label><input type="password" id="unlinkPw2" class="input" autocomplete="new-password"></div>
          </div>
          <button class="btn btn-primary btn-sm" id="unlinkConfirmBtn">${t('settings.signin_unlink_confirm')}</button>
        </div>
        <button class="btn btn-secondary btn-sm" id="unlinkBtn">${t('settings.signin_unlink', { provider: esc(name) })}</button>
      `);
      document.getElementById('unlinkBtn').onclick = () => {
        document.getElementById('unlinkForm').style.display = '';
        document.getElementById('unlinkBtn').style.display = 'none';
        document.getElementById('unlinkPw').focus();
      };
      document.getElementById('unlinkConfirmBtn').onclick = async () => {
        const pw = document.getElementById('unlinkPw').value;
        const pw2 = document.getElementById('unlinkPw2').value;
        if (pw !== pw2) return showToast(t('settings.passwords_dont_match'), 'error');
        try {
          await api.ssoUnlink(pw);
          showToast(t('settings.signin_unlinked_toast'), 'success');
          loadSsoLink();
        } catch (e) {
          if (e.code === 'reauth_recent_sign_in_required') return showSignInAgain(document.getElementById('unlinkForm'), e);
          showToast(e.message, 'error');
        }
      };
      return;
    }

    if (!providers.length) {
      paint(`<p style="${muted}">${t('settings.signin_password_only')}</p>`);
      return;
    }
    paint(`
      <p style="${muted};margin-bottom:12px">${t('settings.signin_password_now')}</p>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        ${providers.map((p) => `<button class="btn btn-secondary btn-sm" data-link-slug="${esc(p.slug)}">${t('settings.signin_link', { provider: esc(p.name) })}</button>`).join('')}
      </div>
    `);
    block.querySelectorAll('[data-link-slug]').forEach((btn) => {
      btn.onclick = async () => {
        const slug = btn.dataset.linkSlug;
        const name = providers.find((p) => p.slug === slug)?.name || slug;
        // Deliberately blunt: the password is destroyed, and that is the part people miss.
        if (!(await confirmDialog({ message: t('settings.signin_link_warning', { provider: name }), danger: true }))) return;
        /*
         * Fetch the authorize URL, then navigate to it. NOT location.href straight at the start
         * route: the session is a bearer token in localStorage, so a top-level navigation arrives
         * with no Authorization header and is refused as anonymous.
         */
        try {
          const { url } = await api.ssoLinkStart(slug);
          window.location.href = url;
        } catch (e) { showToast(e.message, 'error'); }
      };
    });
  }

  // A recent sign-in is needed (the server said so): its message, and a button that signs in again.
  function showSignInAgain(where, err) {
    if (!where) { showToast(err.message, 'error'); return; }
    where.querySelector('[data-signin-again]')?.remove();
    const box = document.createElement('div');
    box.setAttribute('data-signin-again', '');
    box.style.cssText = 'margin-top:10px';
    const minutes = Math.round(((err.body && err.body.window_seconds) || 600) / 60);
    box.innerHTML = `<p role="alert" style="font-size:12px;color:var(--text-secondary);margin-bottom:6px">${esc(t('settings.reauth_needed', { minutes }))}</p>
      <button type="button" class="btn btn-secondary btn-sm">${esc(t('account_delete.reauth_button'))}</button>`;
    box.querySelector('button').addEventListener('click', () => signOutToSignIn(err.body && err.body.sso_start));
    where.appendChild(box);
  }

  async function load2FA() {
    const block = document.getElementById('twoFactorBlock');
    if (!block) return;
    const head = `<h4 style="font-size:14px;margin-bottom:8px">${t('settings.2fa_title')}</h4>`;
    const muted = 'color:var(--text-muted);font-size:12px';
    const paint = (inner) => { block.innerHTML = head + inner; };

    let status;
    try { status = await api.totpStatus(); }
    catch (e) { paint(`<p style="${muted}">${esc(e.message)}</p>`); return; }

    // The page may have been left while this was loading: draw nothing into a detached card.
    if (!document.contains(block)) return;

    if (!status.eligible) {
      const provider = (JSON.parse(localStorage.getItem('user') || '{}').auth_provider) || 'SSO';
      paint(`<p style="${muted}">${t('settings.2fa_sso_note', { provider: esc(provider) })}</p>`);
      return;
    }
    if (status.enabled) return showEnabled(status.recovery_codes_remaining);
    return showDisabled();

    function showDisabled() {
      paint(`
        <p style="${muted};margin-bottom:12px">${t('settings.2fa_desc')}
          <span style="color:var(--text-secondary);margin-inline-start:6px">${t('settings.2fa_status_off')}</span></p>
        <button class="btn btn-primary btn-sm" id="enable2faBtn">${t('settings.2fa_enable')}</button>`);
      document.getElementById('enable2faBtn').addEventListener('click', startEnroll);
    }

    // Turning it on asks for presence first (server checkPresence), as adding a passkey does: the
    // current password, or for an account with no password here, a recent sign-in.
    function startEnroll() {
      if (!(status.reauth && status.reauth.method === 'password')) return runSetup();
      paint(`
        <p style="${muted};margin-bottom:8px">${esc(t('settings.2fa_reauth_prompt'))}</p>
        <div class="form-group" style="max-width:320px"><label>${esc(t('settings.current_password'))}</label><input type="password" id="enroll2faPassword" class="input" autocomplete="current-password"></div>
        <div style="display:flex;gap:8px">
          <button class="btn btn-primary btn-sm" id="enroll2faContinue">${esc(t('settings.2fa_continue'))}</button>
          <button class="btn btn-secondary btn-sm" id="enroll2faCancel">${t('settings.2fa_cancel')}</button>
        </div>`);
      const pwEl = document.getElementById('enroll2faPassword');
      pwEl.focus();
      const go = () => {
        if (!pwEl.value) { showToast(t('passkey.password_required'), 'error'); return; }
        runSetup(pwEl.value);
      };
      document.getElementById('enroll2faContinue').addEventListener('click', go);
      pwEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
      document.getElementById('enroll2faCancel').addEventListener('click', load2FA);
    }

    async function runSetup(password) {
      let data;
      try { data = await api.totpSetup(password); } catch (e) {
        if (e.code === 'reauth_recent_sign_in_required') { showDisabled(); showSignInAgain(block, e); return; }
        showToast(e.message, 'error');
        return;
      }
      const qr = data.qr_data_url
        ? `<img src="${data.qr_data_url}" alt="TOTP QR" width="200" height="200" style="border-radius:8px;background:#fff;padding:6px">`
        : `<p style="${muted}">${t('settings.2fa_setup_manual')}</p>`;
      paint(`
        <p style="${muted};margin-bottom:10px">${t('settings.2fa_setup_scan')}</p>
        <div style="display:flex;gap:20px;flex-wrap:wrap;align-items:flex-start">
          <div>${qr}</div>
          <div style="flex:1;min-width:220px">
            <p style="${muted}">${t('settings.2fa_setup_manual')}</p>
            <code style="display:block;word-break:break-all;background:var(--bg-primary);border:1px solid var(--border);border-radius:6px;padding:8px;margin:6px 0 14px;font-family:monospace;font-size:13px">${esc(data.secret)}</code>
            <label style="${muted}">${t('settings.2fa_setup_confirm')}</label>
            <input type="text" id="enroll2faCode" class="input" inputmode="numeric" autocomplete="one-time-code" placeholder="${t('settings.2fa_code_placeholder')}" maxlength="6" style="letter-spacing:4px;text-align:center;font-family:monospace;margin:6px 0">
            <div style="display:flex;gap:8px;margin-top:6px">
              <button class="btn btn-primary btn-sm" id="enroll2faVerify">${t('settings.2fa_verify_enable')}</button>
              <button class="btn btn-secondary btn-sm" id="enroll2faCancel">${t('settings.2fa_cancel')}</button>
            </div>
          </div>
        </div>`);
      const codeEl = document.getElementById('enroll2faCode');
      codeEl.focus();
      const doEnable = async () => {
        const code = codeEl.value.trim();
        if (!code) { showToast(t('settings.2fa_code_required'), 'error'); return; }
        try {
          const r = await api.totpEnable(code);
          showToast(t('settings.2fa_enabled_toast'), 'success');
          showRecoveryCodes(r.recovery_codes);
        } catch (e) { showToast(e.message, 'error'); codeEl.select(); }
      };
      document.getElementById('enroll2faVerify').addEventListener('click', doEnable);
      codeEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') doEnable(); });
      document.getElementById('enroll2faCancel').addEventListener('click', load2FA);
    }

    function showRecoveryCodes(codes) {
      const list = codes.map((c) => `<div>${esc(c)}</div>`).join('');
      const text = codes.join('\n');
      paint(`
        <p style="font-weight:600;margin-bottom:4px">${t('settings.2fa_recovery_title')}</p>
        <p style="${muted};margin-bottom:12px">${t('settings.2fa_recovery_warning')}</p>
        <div style="font-family:monospace;font-size:14px;letter-spacing:1px;background:var(--bg-primary);border:1px solid var(--border);border-radius:8px;padding:14px;display:grid;grid-template-columns:repeat(2,1fr);gap:6px 24px">${list}</div>
        <div style="display:flex;gap:8px;margin-top:12px;flex-wrap:wrap">
          <button class="btn btn-secondary btn-sm" id="copyRecovery">${t('settings.2fa_recovery_copy')}</button>
          <button class="btn btn-secondary btn-sm" id="dlRecovery">${t('settings.2fa_recovery_download')}</button>
          <button class="btn btn-primary btn-sm" id="doneRecovery">${t('settings.2fa_recovery_done')}</button>
        </div>`);
      document.getElementById('copyRecovery').addEventListener('click', async () => {
        try { await navigator.clipboard.writeText(text); showToast(t('settings.2fa_recovery_copy'), 'success'); } catch { /* field is selectable */ }
      });
      document.getElementById('dlRecovery').addEventListener('click', () => {
        const blob = new Blob([text + '\n'], { type: 'text/plain' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = 'screentinker-recovery-codes.txt';
        a.click();
        URL.revokeObjectURL(a.href);
      });
      document.getElementById('doneRecovery').addEventListener('click', load2FA);
    }

    function showEnabled(remaining) {
      paint(`
        <p style="margin-bottom:12px">
          <span style="color:var(--success);font-weight:600">✓ ${t('settings.2fa_status_on')}</span>
          <span style="${muted};margin-inline-start:10px">${t('settings.2fa_recovery_remaining', { n: remaining })}</span></p>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button class="btn btn-secondary btn-sm" id="regen2faBtn">${t('settings.2fa_recovery_regenerate')}</button>
          <button class="btn btn-danger btn-sm" id="disable2faBtn">${t('settings.2fa_disable')}</button>
        </div>
        <div id="twoFactorAction" style="margin-top:12px"></div>`);
      document.getElementById('disable2faBtn').addEventListener('click', () => promptCode({
        prompt: t('settings.2fa_disable_prompt'), confirm: t('settings.2fa_disable_confirm'), danger: true,
        run: async (code) => { await api.totpDisable(code); showToast(t('settings.2fa_disabled_toast'), 'success'); load2FA(); },
      }));
      document.getElementById('regen2faBtn').addEventListener('click', () => promptCode({
        prompt: t('settings.2fa_regen_prompt'), confirm: t('settings.2fa_regen_confirm'),
        run: async (code) => { const r = await api.totpRegenRecovery(code); showRecoveryCodes(r.recovery_codes); },
      }));
    }

    function promptCode({ prompt, confirm, danger, run }) {
      const box = document.getElementById('twoFactorAction');
      box.innerHTML = `
        <p style="${muted};margin-bottom:6px">${prompt}</p>
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
          <input type="text" id="twoFactorActionCode" class="input" autocomplete="one-time-code" autocapitalize="characters" spellcheck="false" placeholder="${t('settings.2fa_code_placeholder')}" maxlength="40" style="max-width:170px;letter-spacing:3px;text-align:center;font-family:monospace">
          <button class="btn btn-sm ${danger ? 'btn-danger' : 'btn-primary'}" id="twoFactorActionConfirm">${confirm}</button>
          <button class="btn btn-secondary btn-sm" id="twoFactorActionCancel">${t('settings.2fa_cancel')}</button>
        </div>`;
      const codeEl = document.getElementById('twoFactorActionCode');
      codeEl.focus();
      const go = async () => {
        const code = codeEl.value.trim();
        if (!code) { showToast(t('settings.2fa_code_required'), 'error'); return; }
        try { await run(code); } catch (e) { showToast(e.message, 'error'); codeEl.select(); }
      };
      document.getElementById('twoFactorActionConfirm').addEventListener('click', go);
      codeEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
      document.getElementById('twoFactorActionCancel').addEventListener('click', () => { box.innerHTML = ''; });
    }
  }

  // ==================== Passkeys (3.0) ====================
  // List / add / rename / remove this account's passkeys (server/routes/passkeys.js). Every value
  // from the server reaches the page through esc().
  async function loadPasskeys() {
    const block = document.getElementById('passkeyBlock');
    if (!block) return;
    const muted = 'color:var(--text-muted);font-size:12px';
    const paint = (inner) => { block.innerHTML = `<h4 style="font-size:14px;margin-bottom:8px">${esc(t('passkey.title'))}</h4>${inner}`; };

    let st;
    try { st = await api.passkeysList(); }
    catch (e) { paint(`<p style="${muted}">${esc(e.message)}</p>`); return; }

    // The page may have been left while this was loading: draw nothing into a detached card.
    if (!document.contains(block)) return;

    if (!st.available) {
      // Never silently bound to whatever address this page happens to be on: say why it is off,
      // and to the people who can fix it, how.
      paint(`<p style="${muted}">${esc(unavailableMessage(st.reason, isSuperAdmin))}</p>`);
      return;
    }
    if (!st.eligible && !st.passkeys.length) {
      paint(`<p style="${muted}">${esc(t(user.auth_provider === 'local' ? 'passkey.sso_only_note' : 'passkey.sso_account_note'))}</p>`);
      return;
    }

    const fmt = (ts) => (ts ? new Date(ts * 1000).toLocaleDateString() : '');
    const rows = st.passkeys.map((p) => `
      <div class="passkey-row" data-id="${esc(p.id)}" style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;padding:8px 0;border-bottom:1px solid var(--border)">
        <div style="flex:1;min-width:180px">
          <div style="font-weight:500">${esc(p.name)}${p.backed_up ? ` <span style="${muted};margin-inline-start:6px">${esc(t('passkey.synced'))}</span>` : ''}</div>
          <div style="${muted}">${esc(t('passkey.added_on', { date: fmt(p.created_at) }))} · ${esc(p.last_used_at ? t('passkey.last_used', { date: fmt(p.last_used_at) }) : t('passkey.never_used'))}</div>
        </div>
        <button class="btn btn-secondary btn-sm" data-pk-rename>${esc(t('passkey.rename'))}</button>
        <button class="btn btn-danger btn-sm" data-pk-remove>${esc(t('passkey.remove'))}</button>
      </div>`).join('');

    // Why adding is not offered on this page, if it is not.
    let addNote = '';
    if (!st.eligible) addNote = t('passkey.sso_only_note');
    else if (inManagerApp()) addNote = t('passkey.not_in_app');
    else if (!passkeysSupported()) addNote = t('passkey.browser_unsupported');
    else if (st.origin && st.origin !== window.location.origin) addNote = t('passkey.wrong_address', { origin: st.origin });
    else if (st.passkeys.length >= st.max) addNote = t('passkey.limit', { n: st.max });

    paint(`
      <p style="${muted};margin-bottom:10px">${esc(t('passkey.desc'))}</p>
      ${rows || `<p style="${muted};margin-bottom:10px">${esc(t('passkey.none'))}</p>`}
      ${addNote ? `<p style="${muted};margin-top:10px">${esc(addNote)}</p>` : `
      <div style="margin-top:12px">
        <button class="btn btn-primary btn-sm" id="passkeyAddBtn">${esc(t('passkey.add'))}</button>
        <div id="passkeyAddForm" style="display:none;margin-top:10px">
          <p style="${muted};margin-bottom:8px">${esc(t(st.totp_enabled ? 'passkey.reauth_prompt_totp' : 'passkey.reauth_prompt'))}</p>
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:10px">
            <div class="form-group"><label>${esc(t('passkey.name_label'))}</label><input type="text" id="passkeyName" class="input" maxlength="64" value="${esc(suggestedPasskeyName())}"></div>
            <div class="form-group"><label>${esc(t('settings.current_password'))}</label><input type="password" id="passkeyPassword" class="input" autocomplete="current-password"></div>
            ${st.totp_enabled ? `<div class="form-group"><label>${esc(t('auth.mfa_code_label'))}</label><input type="text" id="passkeyCode" class="input" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="${esc(t('settings.2fa_code_placeholder'))}"></div>` : ''}
          </div>
          <div style="display:flex;gap:8px">
            <button class="btn btn-primary btn-sm" id="passkeyCreateBtn">${esc(t('passkey.create'))}</button>
            <button class="btn btn-secondary btn-sm" id="passkeyCancelBtn">${esc(t('settings.2fa_cancel'))}</button>
          </div>
        </div>
      </div>`}`);

    const form = document.getElementById('passkeyAddForm');
    document.getElementById('passkeyAddBtn')?.addEventListener('click', (e) => {
      e.target.style.display = 'none';
      form.style.display = 'block';
      document.getElementById('passkeyPassword')?.focus();
    });
    document.getElementById('passkeyCancelBtn')?.addEventListener('click', loadPasskeys);
    document.getElementById('passkeyCreateBtn')?.addEventListener('click', async (e) => {
      const btn = e.target;
      const password = document.getElementById('passkeyPassword').value;
      if (!password) { showToast(t('passkey.password_required'), 'error'); return; }
      btn.disabled = true;
      try {
        await addPasskey({
          password,
          code: document.getElementById('passkeyCode')?.value.trim(),
          name: document.getElementById('passkeyName').value.trim(),
        });
        showToast(t('passkey.added_toast'), 'success');
        loadPasskeys();
      } catch (err) {
        if (!err.cancelled) showToast(err.message, 'error');
        btn.disabled = false;
      }
    });

    block.querySelectorAll('.passkey-row').forEach((row) => {
      const id = row.dataset.id;
      const current = (st.passkeys.find((p) => p.id === id) || {}).name || '';
      row.querySelector('[data-pk-rename]').addEventListener('click', async () => {
        const name = await promptDialog({ label: t('passkey.rename_prompt'), value: current });
        if (name == null || !name.trim()) return;
        try { await api.passkeyRename(id, name.trim()); loadPasskeys(); }
        catch (err) { showToast(err.message, 'error'); }
      });
      row.querySelector('[data-pk-remove]').addEventListener('click', async () => {
        if (!(await confirmDialog({ message: t('passkey.remove_confirm', { name: current }), danger: true }))) return;
        try {
          await forgetPasskey((await api.passkeyDelete(id) || {}).gone);
          showToast(t('passkey.removed_toast'), 'success');
          loadPasskeys();
        } catch (err) { showToast(err.message, 'error'); }
      });
    });
  }

  loadTokens();
  loadOrgTokens();
  load2FA();
  loadPasskeys();
  loadSsoLink();
  document.getElementById('revokeOtherSessionsBtn')?.addEventListener('click', async (e) => {
    e.target.disabled = true;
    try { await api.revokeOtherSessions(); showToast(t('settings.sessions_revoked'), 'success'); }
    catch (err) { showToast(err.message, 'error'); }
    finally { e.target.disabled = false; }
  });

  /*
   * Report the outcome of a link round trip.
   *
   * The callback returns to #/settings rather than the login page — an authenticated user bounced
   * to a login screen to be told "that did not work" reads as having been signed out. Params are
   * stripped afterwards so a refresh or a copied URL does not replay the message.
   */
  (function reportLinkOutcome() {
    const q = new URLSearchParams((location.hash.split('?')[1] || ''));
    const linked = q.get('sso_linked');
    const err = q.get('sso_error');
    if (!linked && !err) return;
    if (linked) {
      showToast(t('settings.signin_linked_toast', { provider: linked }), 'success');
    } else {
      const known = ['link_email_mismatch', 'link_already_used', 'not_linkable', 'no_email',
        'email_unverified', 'verification_failed', 'provider_unavailable', 'provider_refused',
        'unknown_provider', 'expired', 'bad_state', 'no_code', 'server_error'];
      const key = known.includes(err) ? `settings.signin_err_${err}` : 'auth.sso_failed';
      showToast(t(key), 'error');
    }
    history.replaceState(null, '', location.pathname + location.search + '#/settings');
    loadSsoLink();
  }());

  // #73: agency scope reveals a playlist picker (the token's allowlist). Loaded lazily once.
  const tokScopeSel = document.getElementById('tokScope');
  let agencyPlaylistsLoaded = false;
  tokScopeSel?.addEventListener('change', async () => {
    const picker = document.getElementById('agencyPlaylistPicker');
    const isAgency = tokScopeSel.value === 'agency';
    picker.style.display = isAgency ? 'block' : 'none';
    if (isAgency && !agencyPlaylistsLoaded) {
      agencyPlaylistsLoaded = true;
      const list = document.getElementById('agencyPlaylistList');
      const pls = await api.getPlaylists().catch(() => []);
      list.innerHTML = pls.length
        ? pls.map(p => p.zoned
            ? `<label style="display:flex;gap:8px;align-items:center;font-size:13px;opacity:.5"><input type="checkbox" disabled> ${esc(p.name)} <span style="font-size:11px;color:var(--text-muted)">— ${esc(t('apitoken.zoned_playlist_reason'))}</span></label>`
            : `<label style="display:flex;gap:8px;align-items:center;font-size:13px"><input type="checkbox" class="agency-pl" value="${esc(String(p.id))}"> ${esc(p.name)}</label>`).join('')
        : `<p style="color:var(--text-muted);font-size:12px">${t('apitoken.agency_no_playlists')}</p>`;
      // #158: offer existing folders to bind, or leave on the auto-create default.
      const folders = await api.getFolders().catch(() => []);
      const fsel = document.getElementById('tokUploadFolder');
      if (fsel && folders.length) fsel.insertAdjacentHTML('beforeend', folders.map(f => `<option value="${esc(String(f.id))}">${esc(f.name)}</option>`).join(''));
    }
  });

  /* ── Per-organization SSO ──────────────────────────────────────────────────────────────────
   *
   * Only an org owner/admin sees this. The server enforces the same rule (and answers 404, not
   * 403, so an outsider learns nothing) — this just avoids showing a card the user cannot use.
   */
  const orgId = user.current_organization?.id;
  const canManageSso = orgId && ['org_owner', 'org_admin'].includes(user.current_org_role);

  async function loadSso() {
    const card = document.getElementById('ssoCard');
    if (!card || !canManageSso) return;
    card.style.display = '';
    const listEl = document.getElementById('ssoList');
    let providers = [];
    try {
      const res = await fetch(`/api/organizations/${orgId}/sso`, {
        headers: { Authorization: `Bearer ${localStorage.getItem('token')}` },
      });
      if (!res.ok) throw new Error('load failed');
      providers = (await res.json()).providers || [];
    } catch {
      listEl.innerHTML = `<p style="color:var(--text-muted);font-size:13px">${esc(t('sso.load_failed'))}</p>`;
      return;
    }

    if (!providers.length) {
      listEl.innerHTML = `<p style="color:var(--text-muted);font-size:13px">${esc(t('sso.none'))}</p>`;
      return;
    }

    // Requiring SSO is a separate decision from having it, so it gets its own block rather than
    // hiding inside a provider — an organization may have several providers and one answer.
    let onlyState = null;
    try {
      const r = await fetch(`/api/organizations/${orgId}/sso-only`, {
        headers: { Authorization: `Bearer ${localStorage.getItem('token')}` },
      });
      if (r.ok) onlyState = await r.json();
    } catch { /* the providers still render; the toggle simply does not appear */ }
    // #998: whether the instance's own sign-in buttons may add people at our verified domains.
    let joinState = null;
    try {
      const r = await fetch(`/api/organizations/${orgId}/sso-domain-join`, {
        headers: { Authorization: `Bearer ${localStorage.getItem('token')}` },
      });
      if (r.ok) joinState = await r.json();
    } catch { /* as above: no toggle rather than no providers */ }

    const origin = `${window.location.protocol}//${window.location.host}`;
    listEl.innerHTML = providers.map((p) => `
      <div style="border:1px solid var(--border);border-radius:var(--radius);padding:12px;margin-bottom:8px">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
          <div>
            <strong>${esc(p.name)}</strong>
            ${p.enabled ? '' : `<span style="font-size:11px;color:var(--text-muted)"> — ${esc(t('sso.disabled'))}</span>`}
            <div style="font-size:12px;color:var(--text-muted);margin-top:2px">${esc(p.kind === 'saml' ? `${t('sso.protocol_saml')} · ${p.idp_entity_id}`
              : p.kind === 'ldap' ? `${t('sso.protocol_ldap')} · ${p.url}${p.starttls ? ' (StartTLS)' : ''}` : p.issuer)}</div>
            ${p.kind === 'saml' && p.cert ? `<div style="font-size:12px;color:var(--text-muted)">${esc(t('sso.saml_cert_label'))}: ${esc(p.cert.subject)} — ${esc(t('sso.saml_cert_expires'))} ${esc(p.cert.valid_to)}</div>` : ''}
            <div style="font-size:12px;color:var(--text-muted)">${esc(t('sso.domains_label'))}: ${esc(p.email_domains || '—')}</div>
            ${((p.domains || []).some((d) => !d.verified) || (p.domains || []).length === 0)
              ? `<div style="font-size:12px;color:var(--warning,#b45309);margin-top:2px">⚠️ ${esc(t('sso.unverified_warning'))}</div>`
              : ''}
          </div>
          <!-- wrap, do not shrink-to-clip: at 375px this row ran to x=417 on a 375px viewport and
               the page does not scroll horizontally, so "Remove" was simply unreachable. -->
          <div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end">
            <button class="btn btn-secondary btn-sm" data-sso-test="${esc(p.id)}">${esc(p.kind === 'ldap' ? t('sso.ldap_test_connection') : t('sso.test'))}</button>
            <button class="btn btn-secondary btn-sm" data-sso-edit="${esc(p.id)}">${esc(t('sso.edit'))}</button>
            <button class="btn btn-secondary btn-sm" data-sso-toggle="${esc(p.id)}" data-enabled="${p.enabled ? '1' : '0'}">
              ${esc(p.enabled ? t('sso.disable') : t('sso.enable'))}
            </button>
            <button class="btn btn-danger btn-sm" data-sso-delete="${esc(p.id)}">${esc(t('sso.delete'))}</button>
          </div>
        </div>
        <!-- The admin has to paste this into their identity provider, and it must match character
             for character, so it is shown rather than described. -->
        ${p.kind === 'ldap' ? `
        <div style="margin-top:8px;font-size:12px;color:var(--text-muted)">${esc(t('sso.ldap_sign_in_note'))}</div>
        <div style="margin-top:4px;font-size:12px;color:var(--text-muted)">${esc(t('sso.ldap_totp_hint'))}</div>
        <div style="margin-top:8px;display:flex;gap:6px;flex-wrap:wrap;align-items:center;font-size:12px">
          <input type="email" class="input" id="ssoLdapSample-${esc(p.id)}" placeholder="${esc(t('sso.ldap_sample_email'))}" style="max-width:260px">
        </div>` : p.kind === 'saml' ? `
        <div style="margin-top:8px;font-size:12px">
          <div style="font-weight:600;margin-bottom:4px">${esc(t('sso.saml_sp_heading'))}</div>
          ${[['sso.saml_sp_entity_id', p.sp_entity_id], ['sso.saml_acs_url', p.acs_url], ['sso.saml_metadata_url', p.metadata_url]].map(([k, v]) => `
          <div style="color:var(--text-muted);margin-top:4px">${esc(t(k))}</div>
          <code style="display:block;word-break:break-all;padding:6px;background:var(--bg-secondary);border-radius:4px">${esc(v)}</code>`).join('')}
          <div style="color:var(--text-muted);margin-top:6px">${esc(t('sso.saml_nameid_hint'))}</div>
        </div>` : `
        <div style="margin-top:8px;font-size:12px">
          <div style="color:var(--text-muted)">${esc(t('sso.callback_label'))}</div>
          <code style="display:block;word-break:break-all;padding:6px;background:var(--bg-secondary);border-radius:4px">${esc(origin + p.callback_url)}</code>
        </div>`}

        <!-- Editing is per provider, because an organization may have several (one per domain, or
             one per identity provider after a merger) and they are configured independently. -->
        <!-- Domain proof. A claimed domain routes NOBODY until DNS confirms the organization
             controls it, so the state of each one is shown plainly rather than left to be inferred
             from a login that silently does not work. -->
        ${(p.domains || []).length ? `
        <div style="margin-top:10px;font-size:12px">
          <div style="color:var(--text-muted);margin-bottom:4px">${esc(t('sso.domains_heading'))}</div>
          ${p.domains.map((d, di) => `
            <div style="border:1px solid var(--border);border-radius:4px;padding:8px;margin-bottom:6px">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
                <div><strong>${esc(d.domain)}</strong>
                  ${d.verified
                    ? `<span style="color:var(--success,#15803d)"> — ${esc(t('sso.domain_verified'))}</span>`
                    : `<span style="color:var(--warning,#b45309)"> — ${esc(t('sso.domain_pending'))}</span>`}
                </div>
                ${d.verified ? '' : `<button class="btn btn-secondary btn-sm" data-sso-verify="${esc(p.id)}" data-domain="${esc(d.domain)}" data-di="${di}">${esc(t('sso.verify_now'))}</button>`}
              </div>
              ${d.verified ? '' : `
                <div style="margin-top:6px;color:var(--text-muted)">${esc(t('sso.dns_instructions'))}</div>
                <code style="display:block;word-break:break-all;padding:6px;background:var(--bg-secondary);border-radius:4px;margin-top:4px">${esc(d.record_name)}  TXT  ${esc(d.txt_value)}</code>
`}
              <!-- ONE place for the outcome. The last failure is persisted server-side and was
                   rendered here, while the click handler wrote the live result into a second
                   element below it — so retrying showed the identical sentence twice, in two
                   different colours. The handler replaces this element's text instead. -->
              <div id="ssoVerify-${esc(p.id)}-${di}" style="margin-top:4px;color:var(--danger,#b91c1c)">${d.verified ? '' : esc(d.last_error || '')}</div>
            </div>`).join('')}
        </div>` : ''}

        <div id="ssoTest-${esc(p.id)}" style="display:none;margin-top:8px;font-size:12px"></div>
        <div id="ssoEdit-${esc(p.id)}" style="display:none;margin-top:12px;padding-top:12px;border-top:1px solid var(--border);display:none">
          <div style="display:grid;gap:10px;max-width:560px">
            <div class="form-group"><label>${esc(t('sso.f_name'))}</label>
              <input type="text" class="input" data-f="name" value="${esc(p.name)}"></div>
            ${p.kind === 'saml' ? `
            <div class="form-group"><label>${esc(t('sso.f_saml_metadata'))}</label>
              <textarea class="input" data-f="metadata_xml" rows="3" spellcheck="false" style="font-family:monospace;font-size:11px"></textarea>
              <div style="font-size:11px;color:var(--text-muted);margin-top:4px">${esc(t('sso.f_saml_metadata_edit_hint'))}</div></div>
            <div class="form-group"><label>${esc(t('sso.f_saml_entity_id'))}</label>
              <input type="text" class="input" data-f="idp_entity_id" value="${esc(p.idp_entity_id)}"></div>
            <div class="form-group"><label>${esc(t('sso.f_saml_sso_url'))}</label>
              <input type="url" class="input" data-f="sso_url" value="${esc(p.sso_url || '')}"></div>
            <div class="form-group"><label>${esc(t('sso.f_saml_cert'))}</label>
              <textarea class="input" data-f="cert" rows="3" spellcheck="false" style="font-family:monospace;font-size:11px" placeholder="-----BEGIN CERTIFICATE-----"></textarea>
              <div style="font-size:11px;color:var(--text-muted);margin-top:4px">${esc(t('sso.f_saml_cert_edit_hint'))}</div></div>
            ` : p.kind === 'ldap' ? `
            <div class="form-group"><label>${esc(t('sso.f_ldap_url'))}</label>
              <input type="text" class="input" data-f="url" value="${esc(p.url)}" spellcheck="false"></div>
            <label style="display:flex;align-items:center;gap:6px;font-size:13px">
              <input type="checkbox" data-f="starttls" ${p.starttls ? 'checked' : ''}> ${esc(t('sso.f_ldap_starttls'))}</label>
            <div class="form-group"><label>${esc(t('sso.f_ldap_ca'))}</label>
              <textarea class="input" data-f="ca_cert" rows="3" spellcheck="false" style="font-family:monospace;font-size:11px" placeholder="-----BEGIN CERTIFICATE-----"></textarea>
              <div style="font-size:11px;color:var(--text-muted);margin-top:4px">${esc(p.has_ca_cert ? `${t('sso.ldap_ca_set')} ${t('sso.f_ldap_ca_edit_hint')}` : t('sso.f_ldap_ca_hint'))}</div>
              ${p.has_ca_cert ? `
              <label style="display:flex;align-items:center;gap:6px;font-size:12px;margin-top:6px">
                <input type="checkbox" data-f="clear_ca"> ${esc(t('sso.ldap_ca_clear'))}</label>` : ''}</div>
            <div class="form-group"><label>${esc(t('sso.f_ldap_bind_dn'))}</label>
              <input type="text" class="input" data-f="bind_dn" value="${esc(p.bind_dn)}" spellcheck="false"></div>
            <div class="form-group"><label>${esc(t('sso.f_ldap_bind_password'))}</label>
              <input type="password" class="input" data-f="bind_password" autocomplete="new-password"
                     placeholder="${esc(p.has_bind_password ? t('sso.secret_set') : t('sso.secret_none'))}">
              <div style="font-size:11px;color:var(--text-muted);margin-top:4px">${esc(t('sso.secret_edit_hint'))} ${esc(t('sso.f_ldap_bind_password_retarget'))}</div></div>
            <div class="form-group"><label>${esc(t('sso.f_ldap_search_base'))}</label>
              <input type="text" class="input" data-f="search_base" value="${esc(p.search_base)}" spellcheck="false"></div>
            <div class="form-group"><label>${esc(t('sso.f_ldap_search_filter'))}</label>
              <input type="text" class="input" data-f="search_filter" value="${esc(p.search_filter)}" spellcheck="false">
              <div style="font-size:11px;color:var(--text-muted);margin-top:4px">${esc(t('sso.f_ldap_search_filter_hint'))}</div></div>
            <div class="form-group"><label>${esc(t('sso.f_ldap_email_attr'))}</label>
              <input type="text" class="input" data-f="email_attribute" value="${esc(p.email_attribute)}" spellcheck="false"></div>
            <div class="form-group"><label>${esc(t('sso.f_ldap_name_attr'))}</label>
              <input type="text" class="input" data-f="name_attribute" value="${esc(p.name_attribute)}" spellcheck="false"></div>
            <div class="form-group"><label>${esc(t('sso.f_ldap_group_dn'))}</label>
              <input type="text" class="input" data-f="group_dn" value="${esc(p.group_dn || '')}" spellcheck="false"></div>
            <div class="form-group"><label>${esc(t('sso.f_ldap_max_attempts'))}</label>
              <input type="number" class="input" data-f="max_attempts" min="1" max="20" value="${esc(p.max_attempts)}"></div>
            <div class="form-group"><label>${esc(t('sso.f_ldap_window'))}</label>
              <input type="number" class="input" data-f="window_minutes" min="5" max="1440" value="${esc(p.window_minutes)}">
              <div style="font-size:11px;color:var(--text-muted);margin-top:4px">${esc(t('sso.f_ldap_lockout_hint'))}</div></div>
            ` : `
            <div class="form-group"><label>${esc(t('sso.f_issuer'))}</label>
              <input type="url" class="input" data-f="issuer" value="${esc(p.issuer)}"></div>
            <div class="form-group"><label>${esc(t('sso.f_client_id'))}</label>
              <input type="text" class="input" data-f="client_id" value="${esc(p.client_id)}"></div>
            <div class="form-group"><label>${esc(t('sso.f_client_secret'))}</label>
              <input type="password" class="input" data-f="client_secret" autocomplete="new-password"
                     placeholder="${esc(p.has_client_secret ? t('sso.secret_set') : t('sso.secret_none'))}">
              <!-- A secret can never be shown back: the API does not return it. Blank therefore means
                   "leave it alone" rather than "clear it", which is what stops a save from silently
                   wiping a working configuration. Clearing is a separate, explicit choice. -->
              <div style="font-size:11px;color:var(--text-muted);margin-top:4px">${esc(t('sso.secret_edit_hint'))}</div>
              ${p.has_client_secret ? `
              <label style="display:flex;align-items:center;gap:6px;font-size:12px;margin-top:6px">
                <input type="checkbox" data-f="clear_secret"> ${esc(t('sso.secret_clear'))}
              </label>` : ''}
            </div>`}
            <div class="form-group"><label>${esc(t('sso.f_domains'))}</label>
              <input type="text" class="input" data-f="email_domains" value="${esc(p.email_domains)}"></div>
            <div style="display:flex;gap:6px">
              <button class="btn btn-primary btn-sm" data-sso-save="${esc(p.id)}" data-kind="${esc(p.kind || 'oidc')}">${esc(t('sso.save'))}</button>
              <button class="btn btn-secondary btn-sm" data-sso-cancel="${esc(p.id)}">${esc(t('sso.cancel'))}</button>
            </div>
          </div>
        </div>
      </div>`).join('');

    listEl.querySelectorAll('[data-sso-toggle]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await ssoRequest('PUT', `/${btn.dataset.ssoToggle}`, { enabled: btn.dataset.enabled !== '1' });
      });
    });
    /*
     * Ask the server to look for the DNS record now. Pull-based on purpose: the admin has just
     * edited DNS and wants an answer, and a failure has to say WHICH failure — not published yet,
     * published wrong, or the claim expired and the record has changed underneath them.
     */
    if (onlyState) {
      const pend = onlyState.pending_removal_request;
      const box = document.createElement('div');
      box.style.cssText = 'border:1px solid var(--border);border-radius:var(--radius);padding:12px;margin-top:4px';
      box.innerHTML = `
        <div style="font-weight:600;margin-bottom:4px">${esc(t('sso.only_heading'))}</div>
        <div style="font-size:12px;color:var(--text-muted);margin-bottom:8px">${esc(t('sso.only_help'))}</div>
        ${onlyState.sso_only ? `
          <div style="font-size:13px;margin-bottom:8px">✅ ${esc(t('sso.only_on'))}</div>
          ${pend
            ? `<div style="font-size:12px;color:var(--warning,#b45309)">⏳ ${esc(t('sso.only_pending'))}</div>
               <button class="btn btn-secondary btn-sm" id="ssoOnlyCancel" data-req="${esc(pend.id)}" style="margin-top:6px">${esc(t('sso.only_cancel'))}</button>`
            : `<div style="font-size:12px;color:var(--text-muted);margin-bottom:6px">${esc(t('sso.only_remove_help'))}</div>
               <button class="btn btn-secondary btn-sm" id="ssoOnlyRequest">${esc(t('sso.only_request'))}</button>`}
        ` : `
          <div style="font-size:13px;margin-bottom:8px">${esc(t('sso.only_off'))}</div>
          ${onlyState.verified_domains
            ? `<button class="btn btn-secondary btn-sm" id="ssoOnlyEnable">${esc(t('sso.only_enable'))}</button>`
            : `<div style="font-size:12px;color:var(--warning,#b45309)">⚠️ ${esc(t('sso.only_needs_domain'))}</div>`}
        `}`;
      listEl.appendChild(box);

      const post = async (url, body, method = 'POST') => {
        const r = await fetch(url, {
          method,
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}` },
          body: body ? JSON.stringify(body) : undefined,
        });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) { showToast(j.error || t('sso.only_failed'), 'error'); return null; }
        return j;
      };

      const enableBtn = box.querySelector('#ssoOnlyEnable');
      if (enableBtn) enableBtn.addEventListener('click', async () => {
        // Confirmed, because it removes the only way in for everyone at these domains, and the way
        // back needs the operator rather than this button.
        if (!(await confirmDialog({ message: t('sso.only_confirm'), danger: true }))) return;
        const r = await post(`/api/organizations/${orgId}/sso-only`);
        if (r) {
          showToast(t('sso.only_on'), 'success');
          /*
           * Name the people who just lost their only way in. The server reports them precisely so
           * the admin finds out HERE rather than from a support ticket — and it was being thrown
           * away, which made the whole warning pointless.
           */
          const stranded = r.stranded_members || [];
          if (stranded.length) {
            await alertDialog({ message: t('sso.only_stranded', { list: stranded.join('\n') }) });
          }
          await loadSso();
        }
      });

      const reqBtn = box.querySelector('#ssoOnlyRequest');
      if (reqBtn) reqBtn.addEventListener('click', async () => {
        // Cancel (null) abandons the request; an empty reason is still allowed.
        const answer = await promptDialog({ label: t('sso.only_reason_prompt') });
        if (answer === null) return;
        const reason = answer;
        const r = await post(`/api/organizations/${orgId}/sso-only/removal-request`, { reason });
        if (r) { showToast(t('sso.only_requested'), 'success'); await loadSso(); }
      });

      const cancelBtn = box.querySelector('#ssoOnlyCancel');
      if (cancelBtn) cancelBtn.addEventListener('click', async () => {
        const r = await post(`/api/organizations/${orgId}/sso-only/removal-request/${cancelBtn.dataset.req}`, null, 'DELETE');
        if (r) { showToast(t('sso.only_cancelled'), 'success'); await loadSso(); }
      });
    }

    if (joinState) {
      const jbox = document.createElement('div');
      jbox.style.cssText = 'border:1px solid var(--border);border-radius:var(--radius);padding:12px;margin-top:8px';
      jbox.innerHTML = `
        <label style="display:flex;gap:8px;align-items:flex-start;font-weight:600">
          <input type="checkbox" id="ssoDomainJoin" ${joinState.enabled ? 'checked' : ''}>
          <span>${esc(t('sso.domain_join_label'))}</span>
        </label>
        <div style="font-size:12px;color:var(--text-muted);margin-top:4px">${esc(t('sso.domain_join_help'))}</div>
        ${joinState.verified_domains ? '' : `<div style="font-size:12px;color:var(--warning,#b45309);margin-top:4px">${esc(t('sso.domain_join_needs_domain'))}</div>`}`;
      listEl.appendChild(jbox);
      const cb = jbox.querySelector('#ssoDomainJoin');
      cb.addEventListener('change', async () => {
        const want = cb.checked;
        cb.disabled = true;
        try {
          const r = await fetch(`/api/organizations/${orgId}/sso-domain-join`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}` },
            body: JSON.stringify({ enabled: want }),
          });
          const j = await r.json().catch(() => ({}));
          if (!r.ok) { cb.checked = !want; showToast(j.error || t('sso.only_failed'), 'error'); return; }
          showToast(t(want ? 'sso.domain_join_on' : 'sso.domain_join_off'), 'success');
        } catch {
          cb.checked = !want;
          showToast(t('sso.only_failed'), 'error');
        } finally { cb.disabled = false; }
      });
    }

    listEl.querySelectorAll('[data-sso-verify]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.ssoVerify;
        const domain = btn.dataset.domain;
        // Indexed, not derived from the domain: `a.b.test` and `a-b.test` both slugify to
        // `a-b-test`, and getElementById would put one domain's answer in the other's box.
        const out = document.getElementById(`ssoVerify-${id}-${btn.dataset.di}`);
        btn.disabled = true;
        if (out) { out.style.color = 'var(--text-muted)'; out.textContent = t('sso.verifying'); }
        try {
          const res = await fetch(`/api/organizations/${orgId}/sso/${id}/domains/${encodeURIComponent(domain)}/verify`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${localStorage.getItem('token')}` },
          });
          const body = await res.json().catch(() => ({}));
          if (body.ok) {
            showToast(t('sso.domain_verified_toast', { domain }), 'success');
            await loadSso();       // re-render: the domain now routes, and the card must say so
            return;
          }
          // An expired claim has already been reissued server-side, so the records on screen are
          // stale — reload rather than leaving the admin publishing a value that no longer matches.
          if (body.expired) {
            showToast(body.error || t('sso.verify_failed'), 'error');
            await loadSso();
            return;
          }
          if (out) { out.style.color = 'var(--danger,#b91c1c)'; out.textContent = body.error || t('sso.verify_failed'); }
        } catch {
          if (out) { out.style.color = 'var(--danger,#b91c1c)'; out.textContent = t('sso.verify_failed'); }
        } finally {
          btn.disabled = false;
        }
      });
    });
    listEl.querySelectorAll('[data-sso-test]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.ssoTest;
        const out = document.getElementById(`ssoTest-${id}`);
        if (!out) return;
        out.style.display = '';
        out.textContent = t('sso.testing');
        try {
          // #993: an LDAP test may look one address up (a service-account search, no password).
          const sample = document.getElementById(`ssoLdapSample-${id}`)?.value?.trim() || '';
          const res = await fetch(`/api/organizations/${orgId}/sso/${id}/test`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}` },
            body: JSON.stringify(sample ? { sample_email: sample } : {}),
          });
          const data = await res.json();
          if (!res.ok) { out.textContent = data.error || t('sso.test_failed'); return; }
          /*
           * Literal keys, never a key built by concatenating a check name. Doing that defeats the
           * check in server/test/i18n-keys-exist.js that every key an operator can see is
           * translated — and a check name the UI does not know would render as raw key text. The
           * fallback keeps an unknown one readable instead.
           */
          const CHECK_LABELS = {
            discovery: t('sso.check_discovery'),
            endpoints: t('sso.check_endpoints'),
            signing_keys: t('sso.check_signing_keys'),
            certificate: t('sso.check_certificate'),
            sso_url: t('sso.check_sso_url'),
            ldap_connect: t('sso.check_ldap_connect'),
            ldap_bind: t('sso.check_ldap_bind'),
            ldap_search_base: t('sso.check_ldap_search_base'),
            ldap_sample_user: t('sso.check_ldap_sample_user'),
            ldap_group: t('sso.check_ldap_group'),
            ldap_timeout: t('sso.check_ldap_timeout'),
          };
          // #993: an LDAP check reports a CODE (never the directory's own text), read here.
          const LDAP_CODES = {
            ok: t('sso.ldap_code_ok'),
            ldaps_ok: t('sso.ldap_code_ldaps_ok'),
            starttls_ok: t('sso.ldap_code_starttls_ok'),
            connect_failed: t('sso.ldap_code_connect_failed'),
            tls_failed: t('sso.ldap_code_tls_failed'),
            starttls_refused: t('sso.ldap_code_starttls_refused'),
            timeout: t('sso.ldap_code_timeout'),
            dns_failed: t('sso.ldap_code_dns_failed'),
            blocked_address: t('sso.ldap_code_blocked_address'),
            service_bind_failed: t('sso.ldap_code_service_bind_failed'),
            no_bind_password: t('sso.ldap_code_no_bind_password'),
            search_base_missing: t('sso.ldap_code_search_base_missing'),
            search_failed: t('sso.ldap_code_search_failed'),
            directory_error: t('sso.ldap_code_directory_error'),
            config_invalid: t('sso.ldap_code_config_invalid'),
            found: t('sso.ldap_code_found'),
            no_email: t('sso.ldap_code_no_email'),
            not_found: t('sso.ldap_code_not_found'),
            ambiguous: t('sso.ldap_code_ambiguous'),
            bad_sample: t('sso.ldap_code_bad_sample'),
            member: t('sso.ldap_code_member'),
            not_member: t('sso.ldap_code_not_member'),
          };
          const detailOf = (c) => (c.code ? [LDAP_CODES[c.code] || c.code, c.value].filter(Boolean).join(': ') : (c.detail || ''));
          const rows = (data.checks || []).map((c) => `
            <div>${c.ok ? '✅' : '❌'} ${esc(CHECK_LABELS[c.name] || c.name)}: <span style="color:var(--text-muted)">${esc(detailOf(c))}</span></div>`).join('');
          /*
           * The caveat is shown on SUCCESS, not tucked away. Discovery and keys prove the provider
           * exists and that we could verify a token it signs — they say nothing about whether the
           * client id, the secret, or the redirect URI registration are right. A green tick that
           * implied "SSO works" would send an admin away from the one thing still to check.
           */
          out.innerHTML = rows + (data.ok
            ? `<div style="margin-top:6px;color:var(--text-muted)">${esc(data.note === 'ldap_test' ? t('sso.ldap_test_caveat') : data.acs_url ? t('sso.saml_test_caveat') : t('sso.test_caveat'))}</div>`
            : '');
        } catch {
          out.textContent = t('sso.test_failed');
        }
      });
    });
    listEl.querySelectorAll('[data-sso-edit]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const panel = document.getElementById(`ssoEdit-${btn.dataset.ssoEdit}`);
        if (panel) panel.style.display = panel.style.display === 'none' ? 'block' : 'none';
      });
    });
    listEl.querySelectorAll('[data-sso-cancel]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const panel = document.getElementById(`ssoEdit-${btn.dataset.ssoCancel}`);
        if (panel) panel.style.display = 'none';
      });
    });
    listEl.querySelectorAll('[data-sso-save]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const panel = document.getElementById(`ssoEdit-${btn.dataset.ssoSave}`);
        if (!panel) return;
        const val = (f) => panel.querySelector(`[data-f="${f}"]`)?.value?.trim() ?? '';
        if (btn.dataset.kind === 'saml') {
          // Blank metadata and certificate mean "keep what is stored", exactly like the OIDC secret.
          const body = { name: val('name'), idp_entity_id: val('idp_entity_id'), sso_url: val('sso_url'), email_domains: val('email_domains') };
          if (val('metadata_xml')) body.metadata_xml = val('metadata_xml');
          if (val('cert')) body.cert = val('cert');
          if (!body.name) { showToast(t('sso.saml_missing_fields'), 'error'); return; }
          await ssoRequest('PUT', `/${btn.dataset.ssoSave}`, body);
          return;
        }
        if (btn.dataset.kind === 'ldap') {
          // #993: blank bind password and CA mean "keep what is stored"; the CA has its own remove box.
          const body = {
            name: val('name'), email_domains: val('email_domains'), url: val('url'),
            starttls: !!panel.querySelector('[data-f="starttls"]')?.checked,
            bind_dn: val('bind_dn'), search_base: val('search_base'), search_filter: val('search_filter'),
            email_attribute: val('email_attribute'), name_attribute: val('name_attribute'), group_dn: val('group_dn'),
            max_attempts: val('max_attempts'), window_minutes: val('window_minutes'),
          };
          const pw = panel.querySelector('[data-f="bind_password"]')?.value || '';
          if (pw) body.bind_password = pw;
          if (val('ca_cert')) body.ca_cert = val('ca_cert');
          else if (panel.querySelector('[data-f="clear_ca"]')?.checked) body.ca_cert = '';
          if (!body.name || !body.url || !body.bind_dn || !body.search_base) { showToast(t('sso.ldap_missing_fields'), 'error'); return; }
          await ssoRequest('PUT', `/${btn.dataset.ssoSave}`, body);
          return;
        }
        const body = {
          name: val('name'),
          issuer: val('issuer'),
          client_id: val('client_id'),
          email_domains: val('email_domains'),
        };
        /*
         * Three states, and only these three:
         *   typed a value        -> replace the secret
         *   ticked "remove"      -> send '' so the server clears it
         *   left blank, unticked -> send NOTHING, so the stored secret survives
         * Sending '' on every save is the bug this shape exists to avoid.
         */
        const typed = panel.querySelector('[data-f="client_secret"]')?.value || '';
        const clearing = panel.querySelector('[data-f="clear_secret"]')?.checked;
        if (typed) body.client_secret = typed;
        else if (clearing) body.client_secret = '';

        if (!body.name || !body.issuer || !body.client_id) {
          showToast(t('sso.missing_fields'), 'error');
          return;
        }
        await ssoRequest('PUT', `/${btn.dataset.ssoSave}`, body);
      });
    });
    listEl.querySelectorAll('[data-sso-delete]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!(await confirmDialog({ message: t('sso.confirm_delete'), danger: true }))) return;
        await ssoRequest('DELETE', `/${btn.dataset.ssoDelete}`);
      });
    });
  }

  async function ssoRequest(method, path = '', body) {
    try {
      const res = await fetch(`/api/organizations/${orgId}/sso${path}`, {
        method,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${localStorage.getItem('token')}`,
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      const data = await res.json().catch(() => ({}));
      // The server's message is the useful one here — a bad issuer or a domain already claimed by
      // another organization both say exactly what went wrong, and a generic failure would not.
      if (!res.ok) { showToast(data.error || t('sso.save_failed'), 'error'); return false; }
      // "Saved" for a DELETE read as though nothing had been destroyed.
      showToast(t(method === 'DELETE' ? 'sso.removed' : 'sso.saved'), 'success');
      await loadSso();
      return true;
    } catch {
      showToast(t('sso.save_failed'), 'error');
      return false;
    }
  }

  const ssoKindEl = document.getElementById('ssoKind');
  ssoKindEl?.addEventListener('change', () => {
    const saml = ssoKindEl.value === 'saml';
    const ldap = ssoKindEl.value === 'ldap';
    document.getElementById('ssoSamlFields').style.display = saml ? 'grid' : 'none';
    document.getElementById('ssoLdapFields').style.display = ldap ? 'grid' : 'none';
    document.getElementById('ssoOidcFields').style.display = saml || ldap ? 'none' : 'grid';
  });
  document.getElementById('ssoCreateBtn')?.addEventListener('click', async () => {
    if (ssoKindEl?.value === 'ldap') {
      const v = (id) => document.getElementById(id).value.trim();
      const payload = {
        kind: 'ldap', name: v('ssoName'), email_domains: v('ssoDomains'),
        url: v('ssoLdapUrl'), starttls: document.getElementById('ssoLdapStartTls').checked, ca_cert: v('ssoLdapCa'),
        bind_dn: v('ssoLdapBindDn'), bind_password: document.getElementById('ssoLdapBindPassword').value,
        search_base: v('ssoLdapSearchBase'), search_filter: v('ssoLdapSearchFilter'),
        email_attribute: v('ssoLdapEmailAttr'), name_attribute: v('ssoLdapNameAttr'), group_dn: v('ssoLdapGroupDn'),
        max_attempts: v('ssoLdapMaxAttempts'), window_minutes: v('ssoLdapWindow'),
      };
      if (!payload.name || !payload.url || !payload.bind_dn || !payload.bind_password || !payload.search_base) {
        showToast(t('sso.ldap_missing_fields'), 'error');
        return;
      }
      if (await ssoRequest('POST', '', payload)) {
        ['ssoName', 'ssoDomains', 'ssoLdapUrl', 'ssoLdapCa', 'ssoLdapBindDn', 'ssoLdapBindPassword', 'ssoLdapSearchBase', 'ssoLdapGroupDn']
          .forEach((id) => { document.getElementById(id).value = ''; });
        document.getElementById('ssoAddDetails').open = false;
      }
      return;
    }
    if (ssoKindEl?.value === 'saml') {
      const v = (id) => document.getElementById(id).value.trim();
      const payload = { kind: 'saml', name: v('ssoName'), email_domains: v('ssoDomains') };
      if (v('ssoSamlMetadata')) payload.metadata_xml = v('ssoSamlMetadata');
      else Object.assign(payload, { idp_entity_id: v('ssoSamlEntityId'), sso_url: v('ssoSamlSsoUrl'), cert: v('ssoSamlCert') });
      if (!payload.name || (!payload.metadata_xml && (!payload.idp_entity_id || !payload.sso_url || !payload.cert))) {
        showToast(t('sso.saml_missing_fields'), 'error');
        return;
      }
      if (await ssoRequest('POST', '', payload)) {
        ['ssoName', 'ssoDomains', 'ssoSamlMetadata', 'ssoSamlEntityId', 'ssoSamlSsoUrl', 'ssoSamlCert']
          .forEach((id) => { document.getElementById(id).value = ''; });
        document.getElementById('ssoAddDetails').open = false;
      }
      return;
    }
    const payload = {
      name: document.getElementById('ssoName').value.trim(),
      issuer: document.getElementById('ssoIssuer').value.trim(),
      client_id: document.getElementById('ssoClientId').value.trim(),
      client_secret: document.getElementById('ssoClientSecret').value,
      email_domains: document.getElementById('ssoDomains').value.trim(),
    };
    if (!payload.name || !payload.issuer || !payload.client_id) {
      showToast(t('sso.missing_fields'), 'error');
      return;
    }
    if (await ssoRequest('POST', '', payload)) {
      ['ssoName', 'ssoIssuer', 'ssoClientId', 'ssoClientSecret', 'ssoDomains']
        .forEach((id) => { document.getElementById(id).value = ''; });
      document.getElementById('ssoAddDetails').open = false;
    }
  });

  loadSso();
  if (canManageOrgSecurity) mountCanvaSettings(document.getElementById('canvaSettingsCard'));
  mountCorporateSettings(document.getElementById('corporateCard'));
  if (user.current_workspace_id) mountBrandKit(document.getElementById('brandKitHost'));
  else document.getElementById('brandKitCard')?.remove();
  // Org admins always; a workspace admin too, because the org may let workspaces choose their own
  // storage — when it does not, the server answers 403 and the card stays hidden.
  if (canManageOrgSecurity || user.current_workspace_role === 'workspace_admin') mountStorageSettings(document.getElementById('storageCard'));
  // The server decides (can_manage): org owners and admins only.
  if (canManageOrgSecurity) mountM365Settings(document.getElementById('m365Card'));
  if (canManageOrgSecurity) mountGoogleDriveSettings(document.getElementById('gdriveCard'));
  // BI connections belong to the organization; the card hides itself unless the server says can_manage.
  if (canManageOrgSecurity) mountBiConnections(document.getElementById('biCard'));
  if (canManageOrgSecurity) mountSocialConnections(document.getElementById('socialConnCard'));
  // Meeting-room calendar connections: org owners and admins (the server agrees, and says can_manage).
  if (canManageOrgSecurity) mountRoomSettings(document.getElementById('roomsCard'));
  // #1007 trusted networks: workspace admins (and org admins); the server answers 403/404 to anyone
  // else and the card stays hidden.
  if (user.current_workspace_id && (canManageOrgSecurity || isPlatformAdmin(user) || user.current_workspace_role === 'workspace_admin')) {
    mountLanFenceSettings(document.getElementById('lanFenceCard'), user.current_workspace_id);
  }
  // #1194 zero-touch enrollment keys: workspace admins (and org admins); the server answers 403 to
  // anyone else and the card stays hidden.
  if (user.current_workspace_id && (canManageOrgSecurity || isPlatformAdmin(user) || user.current_workspace_role === 'workspace_admin')) {
    mountEnrollmentKeys(document.getElementById('enrollKeysCard')).catch(() => {});
  }
  // SCIM provisioning belongs to the organization; the server answers 404 to anyone but its admins.
  if (canManageOrgSecurity && orgId) mountScimSettings(document.getElementById('scimCard'), orgId);
  // Settings > AI: workspace admins (the server's can_configure has the last word; the card hides
  // itself otherwise). Deep links: #/settings?section=ai, and ?section=ai-credits for the credits card.
  {
    const section = new URLSearchParams(window.location.hash.split('?')[1] || '').get('section');
    const aiCard = document.getElementById('aiSettingsCard');
    const goTo = (el) => { if (el && el.style.display !== 'none') el.scrollIntoView({ block: 'start' }); };
    if (user.current_workspace_id && (isSuperAdmin || canManageOrgSecurity || user.current_workspace_role === 'workspace_admin')) {
      mountAiSettings(aiCard).then(() => {
        if (section !== 'ai') return;
        if (aiCard.style.display === 'none') showToast(t('private_ai.off_member'), 'info');
        else goTo(aiCard);
      }).catch(() => {});
    } else if (section === 'ai') {
      showToast(t('private_ai.off_member'), 'info');
    }
    if (section === 'ai-credits') setTimeout(() => goTo(document.getElementById('aiCreditsSection')), 800);
  }


  document.getElementById('createTokenBtn')?.addEventListener('click', async () => {
    const name = document.getElementById('tokName').value.trim();
    const scope = document.getElementById('tokScope').value;
    const payload = { name, scope };
    if (scope === 'agency') {
      const ids = [...document.querySelectorAll('#agencyPlaylistList .agency-pl:checked')].map(c => c.value);
      if (!ids.length) return showToast(t('apitoken.agency_needs_playlists'), 'error');
      payload.target_playlist_ids = ids;
      payload.auto_publish = !!document.getElementById('tokAutoPublish')?.checked;
      // #158: blank = auto-create "Agency — <name>"; a value binds that existing folder.
      const fv = document.getElementById('tokUploadFolder')?.value;
      if (fv) payload.upload_folder_id = fv;
    }
    const btn = document.getElementById('createTokenBtn');
    btn.disabled = true;
    try {
      const r = await api.createToken(payload);
      const box = document.getElementById('tokenSecretBox');
      box.style.display = 'block';
      // #73: for agency tokens, surface the handoff (portal URL + a copyable invite). The key
      // is in the invite TEXT, never in a URL (Cloudflare logs query strings + chat apps unfurl
      // links). window.location.origin is the real public host the admin is on (correct behind CF).
      const portalUrl = window.location.origin + '/agency';
      const inviteText = t('apitoken.invite_text', { url: portalUrl, key: r.token });
      box.innerHTML = `
        <div style="background:var(--bg-secondary);border:1px solid var(--accent);border-radius:var(--radius);padding:16px;margin-bottom:16px">
          <h4 style="font-size:14px;margin-bottom:8px">${t('apitoken.secret_title')}</h4>
          <p style="color:var(--danger);font-size:12px;margin-bottom:12px"><strong>${t('apitoken.secret_warning')}</strong></p>
          <div style="display:flex;gap:8px;align-items:center">
            <input type="text" class="input" readonly value="${esc(r.token)}" style="font-family:monospace;flex:1" data-select-on-click>
            <button class="btn btn-secondary btn-sm" id="copyTokenBtn">${t('apitoken.copy')}</button>
          </div>
          ${scope === 'agency' ? `
          <div style="margin-top:12px;border-top:1px solid var(--border);padding-top:12px">
            <label style="font-size:12px;color:var(--text-muted)">${t('apitoken.portal_url_label')}</label>
            <input type="text" class="input" readonly value="${esc(portalUrl)}" style="width:100%;margin-top:4px" data-select-on-click>
            <label style="font-size:12px;color:var(--text-muted);display:block;margin-top:10px">${t('apitoken.invite_label')}</label>
            <textarea class="input" readonly rows="2" style="width:100%;margin-top:4px;font-size:13px;font-family:inherit" data-select-on-click>${esc(inviteText)}</textarea>
            <button class="btn btn-secondary btn-sm" id="copyInviteBtn" style="margin-top:8px">${t('apitoken.copy_invite')}</button>
          </div>` : ''}
        </div>
      `;
      box.querySelectorAll('[data-select-on-click]').forEach((el) => el.addEventListener('click', () => el.select()));
      document.getElementById('copyTokenBtn')?.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(r.token);
          showToast(t('apitoken.copied'), 'success');
        } catch { /* clipboard may be unavailable; the field is selectable */ }
      });
      document.getElementById('copyInviteBtn')?.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(inviteText); // full "go here + paste key" text
          showToast(t('apitoken.copied'), 'success');
        } catch { /* field is selectable as a fallback */ }
      });
      document.getElementById('tokName').value = '';
      showToast(t('apitoken.created_toast'), 'success');
      loadTokens();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  });

  document.getElementById('saveAcctBtn')?.addEventListener('click', async () => {
    const name = document.getElementById('acctName').value.trim();
    if (!name) return showToast(t('settings.toast.name_required'), 'error');
    const email_alerts = !!document.getElementById('acctEmailAlerts')?.checked;
    const btn = document.getElementById('saveAcctBtn');
    btn.disabled = true;
    try {
      const updated = await api.updateMe({ name, email_alerts });
      const stored = JSON.parse(localStorage.getItem('user') || '{}');
      localStorage.setItem('user', JSON.stringify({ ...stored, ...updated }));
      showToast(t('settings.toast.profile_saved'), 'success');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  });

  document.getElementById('changePwBtn')?.addEventListener('click', async () => {
    const current = document.getElementById('acctCurrentPw').value;
    const next = document.getElementById('acctNewPw').value;
    const confirm = document.getElementById('acctConfirmPw').value;
    if (!current) return showToast(t('settings.toast.current_password_required'), 'error');
    if (next.length < 8) return showToast(t('settings.toast.new_password_min_8'), 'error');
    if (next !== confirm) return showToast(t('settings.toast.passwords_dont_match'), 'error');
    const btn = document.getElementById('changePwBtn');
    btn.disabled = true;
    try {
      await api.updateMe({ current_password: current, password: next });
      document.getElementById('acctCurrentPw').value = '';
      document.getElementById('acctNewPw').value = '';
      document.getElementById('acctConfirmPw').value = '';
      showToast(t('settings.toast.password_changed'), 'success');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  });

  const liveFieldPatchToggle = document.getElementById('liveFieldPatchToggle');
  if (liveFieldPatchToggle) {
    liveFieldPatchToggle.addEventListener('change', async (e) => {
      const checkbox = e.currentTarget;
      const on = !!checkbox.checked;
      const workspaceId = user.current_workspace_id;
      if (!workspaceId) { checkbox.checked = !on; showToast(t('settings.no_active_workspace'), 'error'); return; }
      try {
        await api.setLiveFieldPatch(workspaceId, on);
        user.current_organization = { ...(user.current_organization || {}), live_field_patch: on ? 1 : 0 };
        localStorage.setItem('user', JSON.stringify(user));
        const label = checkbox.parentElement?.querySelector('span');
        if (label) label.textContent = on ? t('settings.on') : t('settings.off');
        showToast(on ? t('settings.live_field.enabled') : t('settings.live_field.disabled'), 'success');
      } catch (err) {
        checkbox.checked = !on;
        showToast(err.message, 'error');
      }
    });
  }

  const pdfMaxEdgeSelect = document.getElementById('pdfMaxEdgeSelect');
  if (pdfMaxEdgeSelect) {
    pdfMaxEdgeSelect.value = String(user.current_organization?.pdf_max_edge || 1920);
    pdfMaxEdgeSelect.addEventListener('change', async (e) => {
      const select = e.currentTarget;
      const prev = String(user.current_organization?.pdf_max_edge || 1920);
      const val = Number(select.value);
      const workspaceId = user.current_workspace_id;
      if (!workspaceId) { select.value = prev; showToast(t('settings.no_active_workspace'), 'error'); return; }
      try {
        await api.setPdfRenderResolution(workspaceId, val);
        user.current_organization = { ...(user.current_organization || {}), pdf_max_edge: val };
        localStorage.setItem('user', JSON.stringify(user));
        showToast(t('settings.pdf_res.updated'), 'success');
      } catch (err) {
        select.value = prev;
        showToast(err.message, 'error');
      }
    });
  }

  document.getElementById('widgetSandboxIsolationToggle')?.addEventListener('change', async (e) => {
    const checkbox = e.currentTarget;
    const shouldEnableIsolation = !!checkbox.checked;
    const workspaceId = user.current_workspace_id;
    if (!workspaceId) {
      checkbox.checked = !shouldEnableIsolation;
      showToast(t('settings.no_active_workspace'), 'error');
      return;
    }

    if (!shouldEnableIsolation) {
      const confirmed = await openWidgetSandboxDisableConfirmModal(WIDGET_ISOLATION_CONFIRM_PHRASE);
      if (!confirmed) {
        checkbox.checked = true;
        return;
      }
      try {
        await api.updateWorkspaceSecuritySettings(workspaceId, {
          widgetSandboxIsolationDisabled: true,
          confirmationPhrase: WIDGET_ISOLATION_CONFIRM_PHRASE,
        });
        const nextUser = { ...user, current_organization: { ...(user.current_organization || {}), widget_sandbox_isolation_disabled: 1 } };
        localStorage.setItem('user', JSON.stringify(nextUser));
        showToast(t('settings.sandbox.disabled_toast'), 'success');
      } catch (err) {
        checkbox.checked = true;
        showToast(err.message, 'error');
      }
      return;
    }

    try {
      await api.updateWorkspaceSecuritySettings(workspaceId, { widgetSandboxIsolationDisabled: false });
      const nextUser = { ...user, current_organization: { ...(user.current_organization || {}), widget_sandbox_isolation_disabled: 0 } };
      localStorage.setItem('user', JSON.stringify(nextUser));
      showToast(t('settings.sandbox.enabled_toast'), 'success');
    } catch (err) {
      checkbox.checked = false;
      showToast(err.message, 'error');
    }
  });
}

function openWidgetSandboxDisableConfirmModal(confirmationPhrase) {
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.style.display = 'flex';
    overlay.innerHTML = `
      <div class="modal" style="width:min(760px,96vw)">
        <div class="modal-header"><h3>${esc(t('settings.sandbox.modal_title'))}</h3></div>
        <div class="modal-body" style="white-space:pre-wrap;line-height:1.45">${esc(t('settings.sandbox.modal_warning'))}
          <div class="form-group" style="margin-top:16px">
            <label for="widgetSandboxConfirmInput">${esc(t('settings.sandbox.type_phrase'))}</label>
            <div style="margin:6px 0 8px;font-weight:600">${esc(confirmationPhrase)}</div>
            <input id="widgetSandboxConfirmInput" type="text" class="input" autocomplete="off">
          </div>
        </div>
        <div class="modal-footer">
          <button class="btn btn-secondary" id="widgetSandboxConfirmCancel">${esc(t('common.cancel'))}</button>
          <button class="btn btn-danger" id="widgetSandboxConfirmSubmit" disabled>${esc(t('settings.sandbox.disable_btn'))}</button>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);

    const input = overlay.querySelector('#widgetSandboxConfirmInput');
    const submit = overlay.querySelector('#widgetSandboxConfirmSubmit');
    const close = (ok) => {
      overlay.remove();
      resolve(ok);
    };
    const updateEnabled = () => {
      submit.disabled = input.value.trim() !== confirmationPhrase;
    };
    input.addEventListener('input', updateEnabled);
    overlay.querySelector('#widgetSandboxConfirmCancel').addEventListener('click', () => close(false));
    submit.addEventListener('click', () => close(true));
    overlay.addEventListener('click', (ev) => { if (ev.target === overlay) close(false); });
  });
}

async function loadWhiteLabel() {
  const token = localStorage.getItem('token');
  const headers = { Authorization: `Bearer ${token}` };

  // Only show white-label for enterprise plans or platform admins. The plan that counts is the
  // organization's (its owner's, who pays), not only the signed-in admin's own.
  // Use the fresh user cached by render() above, which called api.getMe().
  const user = JSON.parse(localStorage.getItem('user') || '{}');
  const section = document.getElementById('whiteLabelSection');
  const enterprise = user.plan_id === 'enterprise' || user.current_organization?.owner_plan_id === 'enterprise';
  if (section && !enterprise && !isPlatformAdmin(user)) {
    section.innerHTML = `
      <h3>${t('settings.white_label')}</h3>
      <div style="background:var(--bg-secondary);border:1px solid var(--border);border-radius:var(--radius);padding:16px;text-align:center">
        <p style="color:var(--text-secondary);font-size:14px;margin-bottom:8px">${t('settings.white_label_enterprise_only')}</p>
        <a href="#/billing" class="btn btn-secondary btn-sm" style="text-decoration:none">${t('settings.view_plans')}</a>
      </div>
    `;
    return;
  }

  try {
    const res = await fetch('/api/white-label', { headers });
    const wl = await res.json();

    if (wl.brand_name) document.getElementById('wlBrandName').value = wl.brand_name;
    if (wl.logo_url) document.getElementById('wlLogoUrl').value = wl.logo_url;
    if (wl.primary_color) document.getElementById('wlPrimaryColor').value = wl.primary_color;
    if (wl.bg_color) document.getElementById('wlBgColor').value = wl.bg_color;
    if (wl.custom_domain) document.getElementById('wlDomain').value = wl.custom_domain;
    if (wl.favicon_url) document.getElementById('wlFavicon').value = wl.favicon_url;
    if (wl.custom_css) document.getElementById('wlCustomCss').value = wl.custom_css;
    if (wl.hide_branding) document.getElementById('wlHideBranding').checked = true;
  } catch {}

  /*
   * ⚠️ custom_domain and custom_css are PLATFORM-ADMIN-ONLY on the server (routes/white-label.js
   * 403s any non-empty value from anyone else, before writing anything). They used to be sent on
   * every save, pre-filled from GET — so once the platform team had set either one, every later
   * save by the workspace admin was refused outright and the brand name never changed. For
   * everyone else they are shown read-only and LEFT OUT of the body (undefined = "don't touch").
   */
  const canSetDomainAndCss = isPlatformAdmin(user);
  if (!canSetDomainAndCss) {
    for (const id of ['wlDomain', 'wlCustomCss']) {
      const f = document.getElementById(id);
      if (f) { f.readOnly = true; f.title = t('settings.platform_admin_only'); }
    }
  }

  document.getElementById('saveWhiteLabelBtn')?.addEventListener('click', async () => {
    try {
      const body = {
        brand_name: document.getElementById('wlBrandName').value,
        logo_url: document.getElementById('wlLogoUrl').value,
        primary_color: document.getElementById('wlPrimaryColor').value,
        bg_color: document.getElementById('wlBgColor').value,
        favicon_url: document.getElementById('wlFavicon').value,
        hide_branding: document.getElementById('wlHideBranding').checked ? 1 : 0,
      };
      if (canSetDomainAndCss) {
        body.custom_domain = document.getElementById('wlDomain').value;
        body.custom_css = document.getElementById('wlCustomCss').value;
      }
      const res = await fetch('/api/white-label', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      // ⚠️ fetch resolves on a 403 too. Without this a refused save (an editor, or the fields above)
      // still said "Branding saved" while nothing at all had been written.
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || t('settings.toast.branding_save_failed'));
      }
      await resetBranding();
      // This page was rendered with the brand it had on arrival; show the saved one without a reload.
      const about = document.getElementById('aboutBrandName');
      if (about) about.textContent = window.__ST_BRAND_NAME || 'ScreenTinker';
      showToast(t('settings.toast.branding_saved'), 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('previewWhiteLabelBtn')?.addEventListener('click', () => {
    const primary = document.getElementById('wlPrimaryColor').value;
    const bg = document.getElementById('wlBgColor').value;
    applyAccent(document.documentElement, primary);
    document.documentElement.style.setProperty('--bg-primary', bg);
    showToast(t('settings.toast.preview_applied'), 'info');
  });
}

export function cleanup() {}
