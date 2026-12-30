import React, { useEffect, useState } from 'react';
import { api } from '../api';
import { prepareCreationOptions, serializeCreationCredential } from '../webauthn';
import type { AdminAboutInfo, BrandConfig, Channel, PasskeyItem, SourceItem, SystemSettings, User } from '../types';
import { Copy, KeyRound, Pencil, Plus, RefreshCw, Trash2, Upload, Wrench } from 'lucide-react';

type AdminTab = 'sources' | 'users' | 'signal' | 'branding' | 'security' | 'about';

interface Props {
  brand: BrandConfig;
  tabRequest?: { tab: AdminTab; seq: number };
  onTabChange?: (tab: AdminTab) => void;
  onBrandUpdated: () => void;
  onDeliveryUpdated?: () => void;
  notify: (msg: string, isError?: boolean) => void;
}

const ADAPTER_OPTIONS = [
  { value: 'uptime-kuma', label: 'Uptime Kuma', autoResolve: true },
  { value: 'alertmanager', label: 'Prometheus Alertmanager', autoResolve: true },
  { value: 'grafana', label: 'Grafana Unified Alerting', autoResolve: true },
  { value: 'trivy', label: 'Trivy CVE scans', autoResolve: true },
  { value: 'diun', label: 'DIUN (image updates)', autoResolve: false },
  { value: 'proxmox', label: 'Proxmox VE / PBS', autoResolve: true },
  { value: 'truenas', label: 'TrueNAS SCALE / CORE', autoResolve: true },
  { value: 'arr', label: 'Sonarr / Radarr / Prowlarr', autoResolve: true },
  { value: 'crowdsec', label: 'CrowdSec', autoResolve: false },
  { value: 'frigate', label: 'Frigate NVR', autoResolve: true },
  { value: 'gitea', label: 'Gitea webhooks', autoResolve: true },
  { value: 'discord', label: 'Discord webhook (drop-in URL)', autoResolve: true },
  { value: 'gotify', label: 'Gotify /message (drop-in)', autoResolve: false },
  { value: 'generic', label: 'Generic / ntfy-style', autoResolve: false },
];

const adapterSupportsAutoResolve = (val: string) =>
  Boolean(ADAPTER_OPTIONS.find((o) => o.value === val)?.autoResolve);

export const AdminView: React.FC<Props> = ({ brand, tabRequest, onTabChange, onBrandUpdated, onDeliveryUpdated, notify }) => {
  const [tab, setTab] = useState<AdminTab>(tabRequest?.tab || 'sources');
  const [about, setAbout] = useState<AdminAboutInfo | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);

  const selectTab = (next: AdminTab) => {
    setTab(next);
    onTabChange?.(next);
  };

  useEffect(() => {
    if (tabRequest && tabRequest.seq > 0) {
      setTab(tabRequest.tab);
      onTabChange?.(tabRequest.tab);
    }
  }, [tabRequest, onTabChange]);

  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const defaultDeviceLabel = /iPad/.test(ua)
    ? 'iPad'
    : /iPhone|iPod/.test(ua)
      ? 'iPhone'
      : /Android/.test(ua)
        ? 'Android phone'
        : 'Desktop';
  const [passkeys, setPasskeys] = useState<PasskeyItem[]>([]);
  const [pkLabel, setPkLabel] = useState(defaultDeviceLabel);
  const [pkBusy, setPkBusy] = useState(false);
  const [curPw, setCurPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [confirmPw, setConfirmPw] = useState('');
  const [sources, setSources] = useState<SourceItem[]>([]);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [settings, setSettings] = useState<SystemSettings | null>(null);

  const [srcName, setSrcName] = useState('');
  const [srcAdapter, setSrcAdapter] = useState('uptime-kuma');
  const [srcChId, setSrcChId] = useState<string>('');
  const [srcAutoResolve, setSrcAutoResolve] = useState(true);
  const [createdToken, setCreatedToken] = useState<{ name: string; token: string; adapter: string; chSlug: string } | null>(null);
  const [editSrcId, setEditSrcId] = useState<number | null>(null);
  const [editSrcName, setEditSrcName] = useState('');
  const [editSrcAdapter, setEditSrcAdapter] = useState('generic');
  const [editSrcChId, setEditSrcChId] = useState<string>('');
  const [editSrcAutoResolve, setEditSrcAutoResolve] = useState(true);

  const [uName, setUName] = useState('');
  const [uDisplay, setUDisplay] = useState('');
  const [uPass, setUPass] = useState('');
  const [uRole, setURole] = useState<'member' | 'admin'>('member');
  const [uSig, setUSig] = useState('');

  const [sigTestRecipient, setSigTestRecipient] = useState('');
  const [logoBusy, setLogoBusy] = useState(false);

  const loadAll = async () => {
    const [sRes, cRes, uRes, cfgRes] = await Promise.all([
      api<{ sources: SourceItem[] }>('/api/v1/admin/sources'),
      api<{ channels: Channel[] }>('/api/v1/admin/channels'),
      api<{ users: User[] }>('/api/v1/admin/users'),
      api<{ settings: SystemSettings }>('/api/v1/admin/settings'),
    ]);
    setSources(sRes.sources);
    setChannels(cRes.channels);
    setUsers(uRes.users);
    setSettings(cfgRes.settings);
    if (!srcChId && cRes.channels.length > 0) {
      setSrcChId(String(cRes.channels[0].id));
    }
  };

  const loadPasskeys = async () => {
    try {
      const res = await api<{ passkeys: PasskeyItem[] }>('/api/v1/auth/passkeys');
      setPasskeys(res.passkeys);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    loadAll().catch(() => undefined);
    loadPasskeys();
    api<AdminAboutInfo>('/api/v1/admin/about')
      .then(setAbout)
      .catch(() => undefined);
  }, []);

  const registerPasskey = async () => {
    if (!window.PublicKeyCredential) {
      notify('Passkeys are not supported in this browser', true);
      return;
    }
    setPkBusy(true);
    try {
      const { challenge_id, options } = await api<{ challenge_id: string; options: Record<string, any> }>(
        '/api/v1/auth/passkeys/register/options',
        { method: 'POST' }
      );
      const cred = (await navigator.credentials.create({
        publicKey: prepareCreationOptions(options),
      })) as PublicKeyCredential | null;
      if (!cred) {
        notify('Passkey setup cancelled', true);
        return;
      }
      await api('/api/v1/auth/passkeys/register/verify', {
        method: 'POST',
        body: JSON.stringify({
          challenge_id,
          label: pkLabel.trim() || defaultDeviceLabel,
          credential: serializeCreationCredential(cred),
        }),
      });
      await loadPasskeys();
      notify('Passkey added');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to add passkey', true);
    } finally {
      setPkBusy(false);
    }
  };

  const removePasskey = async (id: number) => {
    try {
      await api(`/api/v1/auth/passkeys/${id}`, { method: 'DELETE' });
      await loadPasskeys();
      notify('Passkey removed');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to remove passkey', true);
    }
  };

  const changePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPw !== confirmPw) {
      notify('New passwords do not match', true);
      return;
    }
    try {
      await api('/api/v1/auth/password', {
        method: 'POST',
        body: JSON.stringify({ current_password: curPw, new_password: newPw }),
      });
      setCurPw('');
      setNewPw('');
      setConfirmPw('');
      notify('Password updated');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Password change failed', true);
    }
  };

  const refreshAbout = async (force = true) => {
    setCheckingUpdate(true);
    try {
      const res = await api<AdminAboutInfo>(`/api/v1/admin/about${force ? '?refresh=true' : ''}`);
      setAbout(res);
      notify(
        res.update_available && res.latest_version
          ? `You are on release v${res.version}. Current release is v${res.latest_version}`
          : res.latest_version
            ? 'Up to date'
            : 'Unable to check for updates'
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Update check failed', true);
    } finally {
      setCheckingUpdate(false);
    }
  };

  const copyDiagnostics = () => {
    if (!about) return;
    const kb = Math.round((about.db_size_bytes || 0) / 1024);
    const diag = [
      `Rookery v${about.version} (latest: ${about.latest_version ? `v${about.latest_version}` : 'unknown'})`,
      `Config: ${about.config_source} (${about.config_file})`,
      `Branding: ${about.has_custom_logo ? 'custom persistent logo' : 'default'}`,
      `Database: SQLite (${kb} KB) · ${about.counts.alerts} alerts · ${about.counts.channels} channels · ${about.counts.folders} folders · ${about.counts.sources} sources · ${about.counts.users} users`,
      `Delivery: push=on sms=${about.delivery.sms ? 'on' : 'off'} signal=${about.delivery.signal ? 'on' : 'off'} devices=${about.counts.push_subscriptions}`,
      `Auth: passkeys=${about.counts.passkeys} oidc=${about.auth.oidc ? 'on' : 'off'}`,
      `Runtime: Python ${about.python_version} · TZ=${about.tz}`,
    ].join('\n');
    navigator.clipboard.writeText(diag).then(() => notify('Diagnostics copied (no secrets included)'));
  };

  const copy = (text: string) => {
    navigator.clipboard.writeText(text).then(() => notify('Copied to clipboard'));
  };

  const createSource = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await api<{ source: SourceItem; token: string }>('/api/v1/admin/sources', {
        method: 'POST',
        body: JSON.stringify({
          name: srcName,
          adapter: srcAdapter,
          default_channel_id: srcChId ? Number(srcChId) : null,
          auto_resolve: srcAutoResolve,
        }),
      });
      setCreatedToken({
        name: res.source.name,
        token: res.token,
        adapter: res.source.adapter,
        chSlug: res.source.default_channel_slug || 'general',
      });
      setSrcName('');
      await loadAll();
      notify('Source token created');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to create source', true);
    }
  };

  const deleteSource = async (id: number) => {
    await api(`/api/v1/admin/sources/${id}`, { method: 'DELETE' });
    await loadAll();
    notify('Source revoked');
  };

  const toggleSourceMaintenance = async (s: SourceItem) => {
    try {
      await api(`/api/v1/admin/sources/${s.id}`, {
        method: 'PUT',
        body: JSON.stringify({ maintenance_mode: !s.maintenance_mode }),
      });
      await loadAll();
      notify(s.maintenance_mode ? `${s.name} set to Live` : `${s.name} set to Configuration mode`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to update source', true);
    }
  };

  const startEditSource = (s: SourceItem) => {
    if (editSrcId === s.id) {
      setEditSrcId(null);
      return;
    }
    setEditSrcId(s.id);
    setEditSrcName(s.name);
    setEditSrcAdapter(s.adapter);
    setEditSrcChId(s.default_channel_id ? String(s.default_channel_id) : '');
    setEditSrcAutoResolve(s.auto_resolve ?? true);
  };

  const saveEditSource = async (id: number) => {
    try {
      await api(`/api/v1/admin/sources/${id}`, {
        method: 'PUT',
        body: JSON.stringify({
          name: editSrcName.trim(),
          adapter: editSrcAdapter,
          default_channel_id: editSrcChId ? Number(editSrcChId) : null,
          auto_resolve: editSrcAutoResolve,
        }),
      });
      setEditSrcId(null);
      await loadAll();
      notify('Webhook source updated');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to update source', true);
    }
  };

  const rotateSourceToken = async (s: SourceItem) => {
    if (!window.confirm(`Rotate bearer token for "${s.name}"? The existing token will stop working immediately.`)) {
      return;
    }
    try {
      const res = await api<{ source: SourceItem; token: string }>(`/api/v1/admin/sources/${s.id}/rotate`, {
        method: 'POST',
      });
      setCreatedToken({
        name: res.source.name,
        token: res.token,
        adapter: res.source.adapter,
        chSlug: res.source.default_channel_slug || 'general',
      });
      await loadAll();
      notify(`Bearer token rotated for ${s.name}`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to rotate token', true);
    }
  };

  const createUser = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api('/api/v1/admin/users', {
        method: 'POST',
        body: JSON.stringify({
          username: uName,
          display_name: uDisplay || uName,
          password: uPass,
          role: uRole,
          signal_number: uSig,
        }),
      });
      setUName('');
      setUDisplay('');
      setUPass('');
      setUSig('');
      await loadAll();
      notify('User created');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to create user', true);
    }
  };

  const toggleUserChannel = async (u: User, chId: number) => {
    const cur = new Set(u.channel_ids || []);
    if (cur.has(chId)) cur.delete(chId);
    else cur.add(chId);
    await api(`/api/v1/admin/users/${u.id}/channels`, {
      method: 'PUT',
      body: JSON.stringify({ channel_ids: Array.from(cur) }),
    });
    await loadAll();
  };

  const deleteUser = async (id: number) => {
    try {
      await api(`/api/v1/admin/users/${id}`, { method: 'DELETE' });
      await loadAll();
      notify('User removed');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Delete failed', true);
    }
  };

  const saveSettings = async () => {
    if (!settings) return;
    try {
      const res = await api<{ settings: SystemSettings }>('/api/v1/admin/settings', {
        method: 'PUT',
        body: JSON.stringify(settings),
      });
      setSettings(res.settings);
      onBrandUpdated();
      onDeliveryUpdated?.();
      notify('Settings saved');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save settings', true);
    }
  };

  const resetBranding = async () => {
    if (!settings) return;
    const next = {
      ...settings,
      app_name: 'Rookery',
      app_tagline: 'Self-hosted alert hub and incident routing',
      accent_color: '#FF6B00',
      bg_color: '#000000',
      card_color: '#111114',
    };
    setSettings(next);
    try {
      const res = await api<{ settings: SystemSettings }>('/api/v1/admin/settings', {
        method: 'PUT',
        body: JSON.stringify(next),
      });
      setSettings(res.settings);
      onBrandUpdated();
      notify('Branding reset to defaults');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to reset branding', true);
    }
  };

  const uploadLogo = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setLogoBusy(true);
    try {
      const resp = await fetch('/api/v1/admin/brand/logo', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': file.type },
        body: file,
      });
      if (!resp.ok) {
        const body = await resp.json().catch(() => ({}));
        throw new Error(body.detail || `Upload failed (${resp.status})`);
      }
      onBrandUpdated();
      notify('Logo updated');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Logo upload failed', true);
    } finally {
      setLogoBusy(false);
    }
  };

  const removeLogo = async () => {
    try {
      await api('/api/v1/admin/brand/logo', { method: 'DELETE' });
      onBrandUpdated();
      notify('Logo removed');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to remove logo', true);
    }
  };

  const testSignal = async () => {
    try {
      await api('/api/v1/admin/signal/test', {
        method: 'POST',
        body: JSON.stringify({ recipient: sigTestRecipient || undefined }),
      });
      notify('Signal test sent');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Signal test failed', true);
    }
  };

  const testSms = async () => {
    try {
      await api('/api/v1/admin/sms/test', { method: 'POST' });
      notify('SMS test sent');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'SMS test failed', true);
    }
  };

  const origin = window.location.origin;

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h1 className="text-xl font-medium tracking-tight text-[#EDEDED]">Admin</h1>
        <p className="text-[13px] text-[#71717A] mt-0.5">
          Webhook sources, users, delivery, branding, security, and system info
        </p>
      </div>

      <div className="flex gap-2 overflow-x-auto pb-1 no-scrollbar border-b border-white/[0.08]">
        {[
          { id: 'sources', label: 'Webhook sources' },
          { id: 'users', label: 'Users' },
          { id: 'signal', label: 'Delivery' },
          { id: 'branding', label: 'Branding' },
          { id: 'security', label: 'Security' },
          { id: 'about', label: 'About' },
        ].map((t) => {
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              onClick={() => selectTab(t.id as AdminTab)}
              className={`shrink-0 text-[13px] font-medium px-3 py-2 border-b-2 transition-colors duration-150 cursor-pointer ${
                active
                  ? 'border-[#FF6B00] text-[#EDEDED]'
                  : 'border-transparent text-[#71717A] hover:text-[#A1A1A6]'
              }`}
            >
              {t.label}
            </button>
          );
        })}
      </div>

      {/* SOURCES */}
      {tab === 'sources' && (
        <div className="space-y-4">
          <form onSubmit={createSource} className="bg-[#111114] border border-white/[0.08] rounded-xl p-5 space-y-3">
            <h2 className="text-sm font-medium text-[#EDEDED]">Add webhook source</h2>
            <div className="grid sm:grid-cols-3 gap-3">
              <input
                type="text"
                required
                value={srcName}
                onChange={(e) => setSrcName(e.target.value)}
                placeholder="Name (e.g. Uptime Kuma)"
                className="h-9 bg-black border border-white/[0.08] rounded-lg px-3 text-[13px] text-[#EDEDED] placeholder-[#71717A] focus:outline-none focus:border-[#FF6B00]"
              />
              <select
                value={srcAdapter}
                onChange={(e) => setSrcAdapter(e.target.value)}
                className="h-9 bg-black border border-white/[0.08] rounded-lg px-3 text-[13px] text-[#EDEDED]"
              >
                {ADAPTER_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>{o.label}</option>
                ))}
              </select>
              <select
                value={srcChId}
                onChange={(e) => setSrcChId(e.target.value)}
                className="h-9 bg-black border border-white/[0.08] rounded-lg px-3 text-[13px] text-[#EDEDED]"
              >
                {channels.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3">
              {adapterSupportsAutoResolve(srcAdapter) ? (
                <label className="flex items-center gap-2 text-xs text-[#A1A1A6] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={srcAutoResolve}
                    onChange={(e) => setSrcAutoResolve(e.target.checked)}
                    className="accent-[#FF6B00]"
                  />
                  Auto-resolve alerts when recovery is received
                </label>
              ) : (
                <span />
              )}
              <button
                type="submit"
                className="h-9 inline-flex items-center gap-1.5 bg-[#FF6B00] hover:bg-[#e55f00] text-black text-[13px] font-medium px-4 rounded-lg transition-colors duration-150 cursor-pointer"
              >
                <Plus className="w-4 h-4" strokeWidth={1.5} />
                Create token
              </button>
            </div>
          </form>

          {createdToken && (
            <div className="bg-[#111114] border border-[#FF6B00]/40 rounded-xl p-4 space-y-2 text-[13px]">
              <div className="font-medium text-[#FF6B00]">
                Copy token for {createdToken.name} (shown once)
              </div>
              <div className="flex items-center gap-2 bg-black border border-white/[0.08] rounded-lg px-3 py-2 font-mono text-xs break-all">
                <span className="flex-1 text-[#EDEDED]">{createdToken.token}</span>
                <button onClick={() => copy(createdToken.token)} className="text-[#71717A] hover:text-[#EDEDED] cursor-pointer">
                  <Copy className="w-4 h-4" strokeWidth={1.5} />
                </button>
              </div>
              <div className="text-xs text-[#71717A] pt-1">Endpoint</div>
              <div className="flex items-center gap-2 bg-black border border-white/[0.08] rounded-lg px-3 py-2 font-mono text-xs break-all">
                <span className="flex-1 text-[#EDEDED]">
                  {createdToken.adapter === 'discord'
                    ? `${origin}/api/v1/hooks/discord/${createdToken.token}`
                    : createdToken.adapter === 'gotify'
                      ? `${origin}/message?token=${createdToken.token}`
                      : createdToken.adapter === 'generic'
                        ? `${origin}/api/v1/notify/${createdToken.chSlug}`
                        : `${origin}/api/v1/hooks/${createdToken.adapter}`}
                </span>
                <button
                  onClick={() =>
                    copy(
                      createdToken.adapter === 'discord'
                        ? `${origin}/api/v1/hooks/discord/${createdToken.token}`
                        : createdToken.adapter === 'gotify'
                          ? `${origin}/message?token=${createdToken.token}`
                          : createdToken.adapter === 'generic'
                            ? `${origin}/api/v1/notify/${createdToken.chSlug}`
                            : `${origin}/api/v1/hooks/${createdToken.adapter}`
                    )
                  }
                  className="text-[#71717A] hover:text-[#EDEDED] cursor-pointer"
                >
                  <Copy className="w-4 h-4" strokeWidth={1.5} />
                </button>
              </div>
            </div>
          )}

          <div className="space-y-2.5">
            <div className="rounded-lg border border-[#FF6B00]/25 bg-[#FF6B00]/[0.07] px-3.5 py-2.5 text-xs text-[#D4D4D8] leading-relaxed">
              When running in <strong className="text-[#FF6B00]">Configuration mode</strong>, SMS and Signal messages are held — each alert card only shows what it would have sent so you can dial in rules safely before switching back to <strong className="text-[#EDEDED]">Live</strong>.
            </div>
            {sources.map((s) => {
              const isEditing = editSrcId === s.id;
              return (
                <div key={s.id} className="bg-[#111114] border border-white/[0.08] rounded-xl px-4 py-3 text-[13px] space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="font-medium text-[#EDEDED]">{s.name}</div>
                      <div className="font-mono text-xs text-[#71717A] mt-0.5">
                        {s.adapter} · {s.default_channel_slug || 'general'} · {s.token_prefix}
                        {adapterSupportsAutoResolve(s.adapter) && (s.auto_resolve ?? true) ? ' · auto-resolve' : ''}
                        {s.last_used_at ? ` · used ${new Date(s.last_used_at).toLocaleString()}` : ''}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => toggleSourceMaintenance(s)}
                        data-tip={
                          s.maintenance_mode
                            ? 'Switch to Live delivery'
                            : 'Enable Configuration mode (preview only)'
                        }
                        data-tip-align="right"
                        className={`h-7 inline-flex items-center gap-1.5 text-xs font-medium px-2.5 rounded-md border transition-colors duration-150 cursor-pointer ${
                          s.maintenance_mode
                            ? 'bg-[#FF6B00]/15 border-[#FF6B00]/40 text-[#FF6B00]'
                            : 'bg-[#18181C] border-white/[0.08] text-[#A1A1A6] hover:text-[#EDEDED]'
                        }`}
                      >
                        {s.maintenance_mode ? (
                          <>
                            <Wrench className="w-3 h-3 shrink-0" strokeWidth={1.5} />
                            Configuration mode
                          </>
                        ) : (
                          <>
                            <span className="w-1.5 h-1.5 rounded-full bg-[#30A46C] shrink-0" />
                            Live
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => startEditSource(s)}
                        aria-label={`Edit ${s.name}`}
                        data-tip="Edit webhook source"
                        data-tip-align="right"
                        className={`h-7 w-7 rounded-md inline-flex items-center justify-center transition-colors duration-150 cursor-pointer ${
                          isEditing
                            ? 'bg-[#FF6B00]/15 text-[#FF6B00]'
                            : 'text-[#A1A1A6] hover:text-[#EDEDED] hover:bg-white/[0.08]'
                        }`}
                      >
                        <Pencil className="w-3.5 h-3.5" strokeWidth={1.5} />
                      </button>
                      <button
                        type="button"
                        onClick={() => rotateSourceToken(s)}
                        aria-label={`Rotate token for ${s.name}`}
                        data-tip="Rotate bearer token"
                        data-tip-align="right"
                        className="h-7 w-7 rounded-md inline-flex items-center justify-center text-[#A1A1A6] hover:text-[#EDEDED] hover:bg-white/[0.08] transition-colors duration-150 cursor-pointer"
                      >
                        <RefreshCw className="w-3.5 h-3.5" strokeWidth={1.5} />
                      </button>
                      <button
                        onClick={() => deleteSource(s.id)}
                        aria-label="Revoke source"
                        data-tip="Revoke & delete source"
                        data-tip-align="right"
                        className="text-[#71717A] hover:text-[#E5484D] p-1 transition-colors duration-150 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" strokeWidth={1.5} />
                      </button>
                    </div>
                  </div>
                  {isEditing && (
                    <div className="pt-3 border-t border-white/[0.06] space-y-2.5">
                      <div className="grid sm:grid-cols-3 gap-2.5">
                        <input
                          type="text"
                          value={editSrcName}
                          onChange={(e) => setEditSrcName(e.target.value)}
                          placeholder="Source name"
                          maxLength={80}
                          className="h-9 bg-black border border-white/[0.08] rounded-lg px-3 text-[13px] text-[#EDEDED] focus:outline-none focus:border-[#FF6B00]"
                        />
                        <select
                          value={editSrcAdapter}
                          onChange={(e) => setEditSrcAdapter(e.target.value)}
                          className="h-9 bg-black border border-white/[0.08] rounded-lg px-3 text-[13px] text-[#EDEDED]"
                        >
                          {ADAPTER_OPTIONS.map((o) => (
                            <option key={o.value} value={o.value}>{o.label}</option>
                          ))}
                        </select>
                        <select
                          value={editSrcChId}
                          onChange={(e) => setEditSrcChId(e.target.value)}
                          className="h-9 bg-black border border-white/[0.08] rounded-lg px-3 text-[13px] text-[#EDEDED]"
                        >
                          {channels.map((c) => (
                            <option key={c.id} value={c.id}>{c.name}</option>
                          ))}
                        </select>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        {adapterSupportsAutoResolve(editSrcAdapter) ? (
                          <label className="flex items-center gap-2 text-xs text-[#A1A1A6] cursor-pointer">
                            <input
                              type="checkbox"
                              checked={editSrcAutoResolve}
                              onChange={(e) => setEditSrcAutoResolve(e.target.checked)}
                              className="accent-[#FF6B00]"
                            />
                            Auto-resolve alerts when recovery is received
                          </label>
                        ) : (
                          <span />
                        )}
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setEditSrcId(null)}
                            className="h-8 px-3 rounded-lg bg-[#18181C] text-xs text-[#A1A1A6] hover:text-[#EDEDED] cursor-pointer"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={() => saveEditSource(s.id)}
                            className="h-8 px-3 rounded-lg bg-[#EDEDED] text-black text-xs font-medium cursor-pointer"
                          >
                            Save
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* USERS */}
      {tab === 'users' && (
        <div className="space-y-4">
          <form onSubmit={createUser} className="bg-[#111114] border border-white/[0.08] rounded-xl p-5 space-y-3">
            <h2 className="text-sm font-medium text-[#EDEDED]">Add user</h2>
            <div className="grid sm:grid-cols-3 gap-3">
              <input type="text" required value={uName} onChange={(e) => setUName(e.target.value)} placeholder="Username" className="h-9 bg-black border border-white/[0.08] rounded-lg px-3 text-[13px] text-[#EDEDED] placeholder-[#71717A]" />
              <input type="text" value={uDisplay} onChange={(e) => setUDisplay(e.target.value)} placeholder="Display name" className="h-9 bg-black border border-white/[0.08] rounded-lg px-3 text-[13px] text-[#EDEDED] placeholder-[#71717A]" />
              <input type="password" required minLength={8} value={uPass} onChange={(e) => setUPass(e.target.value)} placeholder="Password (8+ characters)" className="h-9 bg-black border border-white/[0.08] rounded-lg px-3 text-[13px] text-[#EDEDED] placeholder-[#71717A]" />
              <select value={uRole} onChange={(e) => setURole(e.target.value as 'member' | 'admin')} className="h-9 bg-black border border-white/[0.08] rounded-lg px-3 text-[13px] text-[#EDEDED]">
                <option value="member">Member (assigned channels)</option>
                <option value="admin">Admin (all channels)</option>
              </select>
              <input type="tel" value={uSig} onChange={(e) => setUSig(e.target.value)} placeholder="Signal number (optional)" className="h-9 bg-black border border-white/[0.08] rounded-lg px-3 text-[13px] font-mono text-[#EDEDED] placeholder-[#71717A]" />
            </div>
            <button type="submit" className="h-9 inline-flex items-center gap-1.5 bg-[#FF6B00] hover:bg-[#e55f00] text-black text-[13px] font-medium px-4 rounded-lg cursor-pointer">
              <Plus className="w-4 h-4" strokeWidth={1.5} />
              Create user
            </button>
          </form>

          <div className="space-y-2">
            {users.map((u) => (
              <div key={u.id} className="bg-[#111114] border border-white/[0.08] rounded-xl p-4 space-y-3 text-[13px]">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-[#EDEDED]">{u.display_name}</span>
                    <span className="font-mono text-xs text-[#71717A]">@{u.username}</span>
                    <span className="font-mono text-xs text-[#A1A1A6]">{u.role}</span>
                    <span className="font-mono text-xs text-[#71717A] tabular-nums">
                      · {u.push_device_count || 0} devices
                    </span>
                  </div>
                  <button
                    onClick={() => deleteUser(u.id)}
                    aria-label="Remove user"
                    className="text-[#71717A] hover:text-[#E5484D] p-1 transition-colors duration-150 cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" strokeWidth={1.5} />
                  </button>
                </div>
                {u.role === 'admin' ? (
                  <p className="text-xs text-[#71717A]">All channels (admin)</p>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {channels.map((ch) => {
                      const has = (u.channel_ids || []).includes(ch.id);
                      return (
                        <button
                          key={ch.id}
                          onClick={() => toggleUserChannel(u, ch.id)}
                          className={`h-7 text-xs px-2.5 rounded-md border transition-colors duration-150 cursor-pointer ${
                            has
                              ? 'bg-[#EDEDED] text-black border-[#EDEDED] font-medium'
                              : 'bg-black text-[#71717A] border-white/[0.08] hover:text-[#EDEDED]'
                          }`}
                        >
                          {ch.name}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* DELIVERY */}
      {tab === 'signal' && settings && (
        <div className="bg-[#111114] border border-white/[0.08] rounded-xl p-5 space-y-5 text-[13px]">
          <div>
            <h2 className="text-sm font-medium text-[#EDEDED]">Signal, SMS gateway, and message template</h2>
            <p className="text-xs text-[#71717A] mt-1">
              Gateway connections &amp; credentials only. Trigger modes live in Preferences → Notifications.
            </p>
          </div>

          {/* Signal */}
          <div className="space-y-3">
            <label className="flex items-center gap-2.5 text-[#A1A1A6] cursor-pointer">
              <input
                type="checkbox"
                checked={settings.signal_enabled === 'true'}
                onChange={(e) => setSettings({ ...settings, signal_enabled: e.target.checked ? 'true' : 'false' })}
                className="accent-[#FF6B00]"
              />
              Enable Signal delivery
            </label>

            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-[#71717A] mb-1">Signal API URL</label>
                <input
                  type="text"
                  value={settings.signal_api_url}
                  onChange={(e) => setSettings({ ...settings, signal_api_url: e.target.value })}
                  className="w-full h-9 bg-black border border-white/[0.08] rounded-lg px-3 font-mono text-xs text-[#EDEDED]"
                />
              </div>
              <div>
                <label className="block text-xs text-[#71717A] mb-1">Signal sender number</label>
                <input
                  type="tel"
                  value={settings.signal_sender_number}
                  onChange={(e) => setSettings({ ...settings, signal_sender_number: e.target.value })}
                  placeholder="+15550001111"
                  className="w-full h-9 bg-black border border-white/[0.08] rounded-lg px-3 font-mono text-xs text-[#EDEDED] placeholder-[#71717A]"
                />
              </div>
            </div>
          </div>

          {/* SMS Gateway */}
          <div className="space-y-3 pt-4 border-t border-white/[0.06]">
            <label className="flex items-center gap-2.5 text-[#A1A1A6] cursor-pointer">
              <input
                type="checkbox"
                checked={settings.sms_enabled === 'true'}
                onChange={(e) => setSettings({ ...settings, sms_enabled: e.target.checked ? 'true' : 'false' })}
                className="accent-[#FF6B00]"
              />
              Enable SMS gateway
            </label>

            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-[#71717A] mb-1">Provider</label>
                <select
                  value={settings.sms_provider || 'generic'}
                  onChange={(e) => setSettings({ ...settings, sms_provider: e.target.value })}
                  className="w-full h-9 bg-black border border-white/[0.08] rounded-lg px-3 text-[13px] text-[#EDEDED] focus:outline-none focus:border-[#FF6B00]"
                >
                  <option value="generic">Generic HTTP / OAuth2 (JSON)</option>
                  <option value="twilio">Twilio</option>
                </select>
              </div>
              <div>
                <label className="block text-xs text-[#71717A] mb-1">From number</label>
                <input
                  type="tel"
                  value={settings.sms_from_number || ''}
                  onChange={(e) => setSettings({ ...settings, sms_from_number: e.target.value })}
                  placeholder="5555550100"
                  className="w-full h-9 bg-black border border-white/[0.08] rounded-lg px-3 font-mono text-xs text-[#EDEDED] placeholder-[#71717A]"
                />
              </div>
              <div>
                <label className="block text-xs text-[#71717A] mb-1">To number</label>
                <input
                  type="tel"
                  value={settings.sms_to_number || ''}
                  onChange={(e) => setSettings({ ...settings, sms_to_number: e.target.value })}
                  placeholder="5555550199"
                  className="w-full h-9 bg-black border border-white/[0.08] rounded-lg px-3 font-mono text-xs text-[#EDEDED] placeholder-[#71717A]"
                />
              </div>
            </div>

            {settings.sms_provider === 'twilio' ? (
              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-[#71717A] mb-1">Twilio Account SID</label>
                  <input
                    type="text"
                    value={settings.sms_twilio_sid || ''}
                    onChange={(e) => setSettings({ ...settings, sms_twilio_sid: e.target.value })}
                    placeholder="ACxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"
                    className="w-full h-9 bg-black border border-white/[0.08] rounded-lg px-3 font-mono text-xs text-[#EDEDED] placeholder-[#71717A]"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#71717A] mb-1">Twilio Auth Token (env)</label>
                  <div className="h-9 flex items-center bg-black border border-white/[0.08] rounded-lg px-3 font-mono text-xs">
                    <span className={settings.sms_has_twilio_token === 'true' ? 'text-[#4CC38A]' : 'text-[#71717A]'}>
                      {settings.sms_has_twilio_token === 'true'
                        ? 'SMS_TWILIO_TOKEN configured in config.yaml / .env'
                        : 'Set sms.twilio_token in config.yaml (or SMS_TWILIO_TOKEN env)'}
                    </span>
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="grid sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-[#71717A] mb-1">SMS API URL (POST endpoint)</label>
                    <input
                      type="text"
                      value={settings.sms_api_url || ''}
                      onChange={(e) => setSettings({ ...settings, sms_api_url: e.target.value })}
                      placeholder="https://api.example.com/v1/sms"
                      className="w-full h-9 bg-black border border-white/[0.08] rounded-lg px-3 font-mono text-xs text-[#EDEDED] placeholder-[#71717A]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-[#71717A] mb-1">Auth type</label>
                    <select
                      value={settings.sms_auth_type || 'oauth2'}
                      onChange={(e) => setSettings({ ...settings, sms_auth_type: e.target.value })}
                      className="w-full h-9 bg-black border border-white/[0.08] rounded-lg px-3 text-[13px] text-[#EDEDED]"
                    >
                      <option value="oauth2">OAuth2 (Client Credentials)</option>
                      <option value="bearer">Bearer Token</option>
                      <option value="basic">Basic Auth</option>
                      <option value="none">None</option>
                    </select>
                  </div>
                </div>

                {(settings.sms_auth_type || 'oauth2') === 'oauth2' && (
                  <div className="grid sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs text-[#71717A] mb-1">OAuth Token URL</label>
                      <input
                        type="text"
                        value={settings.sms_token_url || ''}
                        onChange={(e) => setSettings({ ...settings, sms_token_url: e.target.value })}
                        placeholder="https://api.example.com/auth/token"
                        className="w-full h-9 bg-black border border-white/[0.08] rounded-lg px-3 font-mono text-xs text-[#EDEDED] placeholder-[#71717A]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-[#71717A] mb-1">OAuth Scope</label>
                      <input
                        type="text"
                        value={settings.sms_scope || ''}
                        onChange={(e) => setSettings({ ...settings, sms_scope: e.target.value })}
                        placeholder="sms:send"
                        className="w-full h-9 bg-black border border-white/[0.08] rounded-lg px-3 font-mono text-xs text-[#EDEDED] placeholder-[#71717A]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-[#71717A] mb-1">Client ID</label>
                      <input
                        type="text"
                        value={settings.sms_client_id || ''}
                        onChange={(e) => setSettings({ ...settings, sms_client_id: e.target.value })}
                        placeholder="Client ID"
                        className="w-full h-9 bg-black border border-white/[0.08] rounded-lg px-3 font-mono text-xs text-[#EDEDED] placeholder-[#71717A]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-[#71717A] mb-1">Client Secret (env)</label>
                      <div className="h-9 flex items-center bg-black border border-white/[0.08] rounded-lg px-3 font-mono text-xs">
                        <span className={settings.sms_has_secret === 'true' ? 'text-[#4CC38A]' : 'text-[#71717A]'}>
                          {settings.sms_has_secret === 'true'
                            ? 'SMS_CLIENT_SECRET configured in config.yaml / .env'
                            : 'Set sms.client_secret in config.yaml (or SMS_CLIENT_SECRET env)'}
                        </span>
                      </div>
                    </div>
                  </div>
                )}

                {settings.sms_auth_type === 'bearer' && (
                  <div>
                    <label className="block text-xs text-[#71717A] mb-1">Bearer Token (env)</label>
                    <div className="h-9 flex items-center bg-black border border-white/[0.08] rounded-lg px-3 font-mono text-xs">
                      <span className={settings.sms_has_api_token === 'true' ? 'text-[#4CC38A]' : 'text-[#71717A]'}>
                        {settings.sms_has_api_token === 'true'
                          ? 'SMS_API_TOKEN configured in config.yaml / .env'
                          : 'Set sms.api_token in config.yaml (or SMS_API_TOKEN env)'}
                      </span>
                    </div>
                  </div>
                )}

                {settings.sms_auth_type === 'basic' && (
                  <div className="grid sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs text-[#71717A] mb-1">Username</label>
                      <input
                        type="text"
                        value={settings.sms_basic_user || ''}
                        onChange={(e) => setSettings({ ...settings, sms_basic_user: e.target.value })}
                        placeholder="Username"
                        className="w-full h-9 bg-black border border-white/[0.08] rounded-lg px-3 font-mono text-xs text-[#EDEDED] placeholder-[#71717A]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-[#71717A] mb-1">Password (env)</label>
                      <div className="h-9 flex items-center bg-black border border-white/[0.08] rounded-lg px-3 font-mono text-xs">
                        <span className={settings.sms_has_basic_pass === 'true' ? 'text-[#4CC38A]' : 'text-[#71717A]'}>
                          {settings.sms_has_basic_pass === 'true'
                            ? 'SMS_BASIC_PASS configured in config.yaml / .env'
                            : 'Set sms.basic_pass in config.yaml (or SMS_BASIC_PASS env)'}
                        </span>
                      </div>
                    </div>
                  </div>
                )}

                <div>
                  <label className="block text-xs text-[#71717A] mb-1">JSON payload template</label>
                  <textarea
                    rows={2}
                    value={settings.sms_payload_template || ''}
                    onChange={(e) => setSettings({ ...settings, sms_payload_template: e.target.value })}
                    placeholder='{"fromNumber": "{from}", "toNumber": "{to}", "message": "{message}"}'
                    className="w-full bg-black border border-white/[0.08] rounded-lg p-3 font-mono text-xs text-[#EDEDED] placeholder-[#71717A] focus:outline-none focus:border-[#FF6B00]"
                  />
                  <p className="text-xs text-[#71717A] mt-1 font-mono">
                    Placeholders: {'{from}'} {'{to}'} {'{message}'}
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* Template & Retention */}
          <div className="space-y-3 pt-4 border-t border-white/[0.06]">
            <div>
              <label className="block text-xs text-[#71717A] mb-1">Message template (Signal &amp; SMS)</label>
              <textarea
                rows={3}
                maxLength={500}
                value={settings.message_template || ''}
                onChange={(e) => setSettings({ ...settings, message_template: e.target.value })}
                placeholder={'[{severity}] #{channel} — {title}\n{message}'}
                className="w-full bg-black border border-white/[0.08] rounded-lg p-3 font-mono text-xs text-[#EDEDED] placeholder-[#71717A] focus:outline-none focus:border-[#FF6B00]"
              />
              <p className="text-xs text-[#71717A] mt-1 font-mono">
                Placeholders: {'{severity}'} {'{channel}'} {'{source}'} {'{title}'} {'{message}'} {'{url}'}
              </p>
            </div>
            <div className="grid sm:grid-cols-2 gap-3 max-w-sm">
              <div>
                <label className="block text-xs text-[#71717A] mb-1">Dedup (sec)</label>
                <input
                  type="number"
                  min={0}
                  value={settings.dedup_window_sec}
                  onChange={(e) => setSettings({ ...settings, dedup_window_sec: e.target.value })}
                  className="w-full h-9 bg-black border border-white/[0.08] rounded-lg px-3 font-mono text-xs text-[#EDEDED] tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs text-[#71717A] mb-1">Retention (days)</label>
                <input
                  type="number"
                  min={1}
                  value={settings.retention_days}
                  onChange={(e) => setSettings({ ...settings, retention_days: e.target.value })}
                  className="w-full h-9 bg-black border border-white/[0.08] rounded-lg px-3 font-mono text-xs text-[#EDEDED] tabular-nums"
                />
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-white/[0.06]">
            <button onClick={saveSettings} className="h-9 bg-[#FF6B00] hover:bg-[#e55f00] text-black font-medium px-4 rounded-lg cursor-pointer">
              Save settings
            </button>
            <input
              type="tel"
              value={sigTestRecipient}
              onChange={(e) => setSigTestRecipient(e.target.value)}
              placeholder="Test recipient number"
              className="h-9 bg-black border border-white/[0.08] rounded-lg px-3 font-mono text-xs text-[#EDEDED] placeholder-[#71717A]"
            />
            <button onClick={testSignal} className="h-9 bg-[#18181C] hover:bg-white/[0.08] border border-white/[0.08] text-[#EDEDED] px-3 rounded-lg cursor-pointer">
              Send test Signal
            </button>
            <button onClick={testSms} className="h-9 bg-[#18181C] hover:bg-white/[0.08] border border-white/[0.08] text-[#EDEDED] px-3 rounded-lg cursor-pointer">
              Send test SMS
            </button>
          </div>
        </div>
      )}

      {/* BRANDING */}
      {tab === 'branding' && settings && (
        <div className="bg-[#111114] border border-white/[0.08] rounded-xl p-5 space-y-5 text-[13px]">
          <div>
            <h2 className="text-sm font-medium text-[#EDEDED]">Branding &amp; appearance</h2>
            <p className="text-xs text-[#71717A] mt-0.5">
              Customize the app name, tagline, logo, and theme colors for all users
            </p>
          </div>

          {/* Live Preview */}
          <div
            className="border border-white/[0.08] rounded-xl p-4 flex items-center justify-between gap-4"
            style={{ backgroundColor: settings.bg_color || '#000000' }}
          >
            <div className="flex items-center gap-3 min-w-0">
              <img
                src={brand.logo_url || '/icons/icon-96x96.png'}
                alt="Preview logo"
                className="w-10 h-10 rounded-lg border border-white/[0.08] object-contain shrink-0"
              />
              <div className="min-w-0">
                <div className="text-sm font-semibold text-[#EDEDED] truncate">
                  {settings.app_name || 'Rookery'}
                </div>
                <div className="text-xs text-[#71717A] truncate">
                  {settings.app_tagline || 'Self-hosted alert hub and incident routing'}
                </div>
              </div>
            </div>
            <span
              className="shrink-0 h-8 inline-flex items-center px-3 rounded-lg text-xs font-medium text-black"
              style={{ backgroundColor: settings.accent_color || '#FF6B00' }}
            >
              Accent
            </span>
          </div>

          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-[#71717A] mb-1">App name</label>
              <input
                type="text"
                maxLength={40}
                value={settings.app_name || ''}
                onChange={(e) => setSettings({ ...settings, app_name: e.target.value })}
                placeholder="Rookery"
                className="w-full h-9 bg-black border border-white/[0.08] rounded-lg px-3 text-[13px] text-[#EDEDED]"
              />
            </div>
            <div>
              <label className="block text-xs text-[#71717A] mb-1">Tagline</label>
              <input
                type="text"
                maxLength={120}
                value={settings.app_tagline || ''}
                onChange={(e) => setSettings({ ...settings, app_tagline: e.target.value })}
                placeholder="Self-hosted alert hub and incident routing"
                className="w-full h-9 bg-black border border-white/[0.08] rounded-lg px-3 text-[13px] text-[#EDEDED]"
              />
            </div>
          </div>

          <div className="grid sm:grid-cols-3 gap-3">
            {([
              ['accent_color', 'Accent color', '#FF6B00'],
              ['bg_color', 'Background color', '#000000'],
              ['card_color', 'Card color', '#111114'],
            ] as const).map(([key, label, fallback]) => (
              <div key={key}>
                <label className="block text-xs text-[#71717A] mb-1">{label}</label>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    value={settings[key] || fallback}
                    onChange={(e) => setSettings({ ...settings, [key]: e.target.value })}
                    className="w-9 h-9 bg-black border border-white/[0.08] rounded-lg cursor-pointer shrink-0"
                  />
                  <input
                    type="text"
                    value={settings[key] || fallback}
                    onChange={(e) => setSettings({ ...settings, [key]: e.target.value })}
                    placeholder={fallback}
                    className="w-full h-9 bg-black border border-white/[0.08] rounded-lg px-3 font-mono text-xs text-[#EDEDED]"
                  />
                </div>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-white/[0.06]">
            <label className="h-9 inline-flex items-center gap-1.5 bg-[#18181C] hover:bg-white/[0.08] border border-white/[0.08] text-[#EDEDED] px-3 rounded-lg cursor-pointer">
              <Upload className="w-3.5 h-3.5" strokeWidth={1.5} />
              {logoBusy ? 'Uploading…' : 'Upload logo'}
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp,image/svg+xml"
                onChange={uploadLogo}
                className="hidden"
                disabled={logoBusy}
              />
            </label>
            {brand.has_logo && (
              <button
                onClick={removeLogo}
                className="h-9 bg-[#18181C] hover:bg-[#E5484D]/15 border border-white/[0.08] text-[#A1A1A6] hover:text-[#E5484D] px-3 rounded-lg cursor-pointer"
              >
                Remove logo
              </button>
            )}
            <button onClick={saveSettings} className="h-9 bg-[#FF6B00] hover:bg-[#e55f00] text-black font-medium px-4 rounded-lg cursor-pointer">
              Save branding
            </button>
            <button
              onClick={resetBranding}
              className="h-9 bg-[#18181C] hover:bg-white/[0.08] border border-white/[0.08] text-[#A1A1A6] hover:text-[#EDEDED] px-3 rounded-lg cursor-pointer"
            >
              Reset defaults
            </button>
          </div>
        </div>
      )}

      {/* SECURITY */}
      {tab === 'security' && (
        <div className="space-y-5 max-w-3xl text-[13px]">
          {settings && (() => {
            const oidcOn = settings.oidc_enabled === 'true';
            const oidcReady = oidcOn && Boolean((settings.oidc_issuer_url || '').trim()) && Boolean((settings.oidc_client_id || '').trim());
            const callbackUri = settings.oidc_redirect_uri || `${origin}/api/v1/auth/oidc/callback`;
            return (
              <section className="bg-[#111114] border border-white/[0.08] rounded-xl p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-medium text-[#EDEDED]">OIDC Single Sign-On</h2>
                    <p className="text-[13px] text-[#71717A] mt-0.5">
                      Connect Authentik, Pocket ID, Authelia, Keycloak, or any OpenID Connect provider
                    </p>
                  </div>
                  <span
                    className={`shrink-0 text-xs px-2 py-0.5 rounded-md font-medium ${
                      oidcReady
                        ? 'bg-[#30A46C]/15 text-[#30A46C]'
                        : oidcOn
                          ? 'bg-[#FF6B00]/15 text-[#FF6B00]'
                          : 'bg-white/[0.06] text-[#71717A]'
                    }`}
                  >
                    {oidcReady ? 'Configured & active' : oidcOn ? 'Incomplete' : 'Disabled'}
                  </span>
                </div>

                <label className="flex items-center gap-2.5 text-[13px] text-[#A1A1A6] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={oidcOn}
                    onChange={(e) => setSettings({ ...settings, oidc_enabled: e.target.checked ? 'true' : 'false' })}
                    className="accent-[#FF6B00]"
                  />
                  Enable OIDC Single Sign-On
                </label>

                <div className="grid sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-[#71717A] mb-1">Button label</label>
                    <input
                      type="text"
                      value={settings.oidc_display_name || ''}
                      onChange={(e) => setSettings({ ...settings, oidc_display_name: e.target.value })}
                      placeholder="SSO"
                      className="w-full h-9 bg-black border border-white/[0.08] rounded-lg px-3 text-[13px] text-[#EDEDED] placeholder-[#71717A] focus:outline-none focus:border-[#FF6B00]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-[#71717A] mb-1">Client ID</label>
                    <input
                      type="text"
                      value={settings.oidc_client_id || ''}
                      onChange={(e) => setSettings({ ...settings, oidc_client_id: e.target.value })}
                      placeholder="your-client-id"
                      className="w-full h-9 bg-black border border-white/[0.08] rounded-lg px-3 font-mono text-xs text-[#EDEDED] placeholder-[#71717A] focus:outline-none focus:border-[#FF6B00]"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs text-[#71717A] mb-1">Issuer URL</label>
                  <input
                    type="url"
                    value={settings.oidc_issuer_url || ''}
                    onChange={(e) => setSettings({ ...settings, oidc_issuer_url: e.target.value })}
                    placeholder="https://auth.yourdomain.com/application/o/rookery/"
                    className="w-full h-9 bg-black border border-white/[0.08] rounded-lg px-3 font-mono text-xs text-[#EDEDED] placeholder-[#71717A] focus:outline-none focus:border-[#FF6B00]"
                  />
                </div>

                <div className="grid sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-[#71717A] mb-1">Scopes</label>
                    <input
                      type="text"
                      value={settings.oidc_scopes || 'openid email profile'}
                      onChange={(e) => setSettings({ ...settings, oidc_scopes: e.target.value })}
                      className="w-full h-9 bg-black border border-white/[0.08] rounded-lg px-3 font-mono text-xs text-[#EDEDED] focus:outline-none focus:border-[#FF6B00]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-[#71717A] mb-1">Admin group (optional)</label>
                    <input
                      type="text"
                      value={settings.oidc_admin_group || ''}
                      onChange={(e) => setSettings({ ...settings, oidc_admin_group: e.target.value })}
                      placeholder="rookery-admins"
                      className="w-full h-9 bg-black border border-white/[0.08] rounded-lg px-3 font-mono text-xs text-[#EDEDED] placeholder-[#71717A] focus:outline-none focus:border-[#FF6B00]"
                    />
                  </div>
                </div>

                <label className="flex items-center gap-2.5 text-[13px] text-[#A1A1A6] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.oidc_auto_provision === 'true'}
                    onChange={(e) =>
                      setSettings({ ...settings, oidc_auto_provision: e.target.checked ? 'true' : 'false' })
                    }
                    className="accent-[#FF6B00]"
                  />
                  Auto-provision new member accounts on first SSO login
                </label>

                <div className="space-y-1.5 pt-2 border-t border-white/[0.06]">
                  <div className="text-xs text-[#71717A]">Callback / Redirect URI</div>
                  <div className="flex items-center gap-2 bg-black border border-white/[0.08] rounded-lg px-3 py-2 font-mono text-xs break-all">
                    <span className="flex-1 text-[#D4D4D8]">{callbackUri}</span>
                    <button
                      type="button"
                      onClick={() => copy(callbackUri)}
                      className="text-[#71717A] hover:text-[#EDEDED] cursor-pointer shrink-0"
                    >
                      <Copy className="w-4 h-4" strokeWidth={1.5} />
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <span
                    className={`text-xs font-mono ${
                      settings.oidc_has_secret === 'true' ? 'text-[#30A46C]' : 'text-[#F59E0B]'
                    }`}
                  >
                    {settings.oidc_has_secret === 'true'
                      ? 'OIDC_CLIENT_SECRET configured in .env'
                      : 'Set OIDC_CLIENT_SECRET in .env (never stored in SQLite)'}
                  </span>
                  <button
                    type="button"
                    onClick={saveSettings}
                    className="h-9 bg-[#FF6B00] hover:bg-[#e55f00] text-black font-medium text-[13px] px-4 rounded-lg cursor-pointer"
                  >
                    Save OIDC settings
                  </button>
                </div>
              </section>
            );
          })()}

          {/* Passkeys */}
          <section className="bg-[#111114] border border-white/[0.08] rounded-xl p-5 space-y-4">
            <div>
              <h2 className="text-sm font-medium text-[#EDEDED]">Passkeys</h2>
              <p className="text-[13px] text-[#71717A] mt-0.5">
                Sign in with Face ID, Touch ID, Android biometrics, or a security key
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <input
                type="text"
                value={pkLabel}
                onChange={(e) => setPkLabel(e.target.value)}
                placeholder="Passkey label"
                maxLength={80}
                className="flex-1 min-w-[180px] h-9 bg-black border border-white/[0.08] rounded-lg px-3 text-[13px] text-[#EDEDED] placeholder-[#71717A] focus:outline-none focus:border-[#FF6B00]"
              />
              <button
                type="button"
                onClick={registerPasskey}
                disabled={pkBusy}
                className="h-9 inline-flex items-center gap-1.5 bg-[#18181C] hover:bg-white/[0.08] disabled:opacity-60 border border-white/[0.08] text-[#EDEDED] text-[13px] font-medium px-4 rounded-lg transition-colors duration-150 cursor-pointer"
              >
                <KeyRound className="w-4 h-4 text-[#A1A1A6]" strokeWidth={1.5} />
                {pkBusy ? 'Waiting' : 'Add passkey'}
              </button>
            </div>
            {passkeys.length > 0 && (
              <div className="divide-y divide-white/[0.06]">
                {passkeys.map((pk) => (
                  <div key={pk.id} className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <KeyRound className="w-4 h-4 text-[#71717A] shrink-0" strokeWidth={1.5} />
                      <div className="min-w-0">
                        <div className="text-[13px] text-[#EDEDED] truncate">{pk.label}</div>
                        <div className="font-mono text-xs text-[#71717A]">
                          {pk.last_used_at
                            ? `Last used ${new Date(pk.last_used_at).toLocaleDateString()}`
                            : `Added ${new Date(pk.created_at).toLocaleDateString()}`}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => removePasskey(pk.id)}
                      aria-label="Remove passkey"
                      className="text-[#71717A] hover:text-[#E5484D] p-1 transition-colors duration-150 cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-4 h-4" strokeWidth={1.5} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Change Password */}
          <form
            onSubmit={changePassword}
            className="bg-[#111114] border border-white/[0.08] rounded-xl p-5 space-y-3"
          >
            <h2 className="text-sm font-medium text-[#EDEDED]">Password</h2>
            <div className="grid sm:grid-cols-3 gap-3">
              <input
                type="password"
                required
                placeholder="Current password"
                value={curPw}
                onChange={(e) => setCurPw(e.target.value)}
                className="h-9 bg-black border border-white/[0.08] rounded-lg px-3 text-[13px] text-[#EDEDED] placeholder-[#71717A] focus:outline-none focus:border-[#FF6B00]"
              />
              <input
                type="password"
                required
                minLength={8}
                placeholder="New password (8+ chars)"
                value={newPw}
                onChange={(e) => setNewPw(e.target.value)}
                className="h-9 bg-black border border-white/[0.08] rounded-lg px-3 text-[13px] text-[#EDEDED] placeholder-[#71717A] focus:outline-none focus:border-[#FF6B00]"
              />
              <input
                type="password"
                required
                minLength={8}
                placeholder="Confirm new password"
                value={confirmPw}
                onChange={(e) => setConfirmPw(e.target.value)}
                className={`h-9 bg-black border rounded-lg px-3 text-[13px] text-[#EDEDED] placeholder-[#71717A] focus:outline-none ${
                  confirmPw && newPw !== confirmPw
                    ? 'border-[#E5484D] focus:border-[#E5484D]'
                    : 'border-white/[0.08] focus:border-[#FF6B00]'
                }`}
              />
            </div>
            {confirmPw && newPw !== confirmPw && (
              <p className="text-xs text-[#E5484D]">New passwords do not match</p>
            )}
            <button
              type="submit"
              className="h-9 bg-[#18181C] hover:bg-white/[0.08] border border-white/[0.08] text-[#EDEDED] text-[13px] font-medium px-4 rounded-lg transition-colors duration-150 cursor-pointer"
            >
              Update password
            </button>
          </form>
        </div>
      )}

      {/* ABOUT */}
      {tab === 'about' && (
        <div className="space-y-4 text-[13px]">
          <div className="bg-[#111114] border border-white/[0.08] rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <img
                src={brand.logo_url || '/icons/icon-96x96.png'}
                alt={brand.app_name}
                className="w-10 h-10 rounded-lg border border-white/[0.08] object-contain shrink-0"
              />
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm font-semibold text-[#EDEDED]">Rookery</span>
                  <span className="font-mono text-xs tabular-nums px-1.5 py-0.5 rounded bg-white/[0.06] border border-white/[0.08] text-[#D4D4D8]">
                    v{about?.version || '1.1.9'}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 mt-1 text-xs">
                  <span
                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                      about?.update_available ? 'bg-[#FF6B00]' : 'bg-[#30A46C]'
                    }`}
                  />
                  {about?.update_available && about.latest_version ? (
                    <span className="text-[#A1A1A6]">
                      Not up to date — you are on release{' '}
                      <span className="font-mono text-[#EDEDED]">v{about.version}</span>, the current release is{' '}
                      <a
                        href={about.release_url}
                        target="_blank"
                        rel="noreferrer"
                        className="font-mono text-[#FF6B00] font-medium hover:underline"
                      >
                        v{about.latest_version}
                      </a>
                    </span>
                  ) : (
                    <span className="text-[#A1A1A6]">
                      {about?.latest_version ? 'Up to date' : `Running v${about?.version || '1.1.9'}`}
                    </span>
                  )}
                </div>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => refreshAbout(true)}
                disabled={checkingUpdate}
                className="h-9 inline-flex items-center gap-1.5 bg-[#18181C] hover:bg-white/[0.08] border border-white/[0.08] text-[#EDEDED] px-3 rounded-lg text-xs font-medium cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${checkingUpdate ? 'animate-spin' : ''}`} strokeWidth={1.5} />
                Check updates
              </button>
              <button
                type="button"
                onClick={copyDiagnostics}
                disabled={!about}
                className="h-9 inline-flex items-center gap-1.5 bg-[#18181C] hover:bg-white/[0.08] border border-white/[0.08] text-[#A1A1A6] hover:text-[#EDEDED] px-3 rounded-lg text-xs font-medium cursor-pointer disabled:opacity-50"
              >
                <Copy className="w-3.5 h-3.5" strokeWidth={1.5} />
                Copy diagnostics
              </button>
            </div>
          </div>

          {about && (
            <div className="grid sm:grid-cols-2 gap-3 text-xs">
              <div className="rounded-xl border border-white/[0.08] bg-[#111114] p-4 space-y-2">
                <div className="text-[#71717A] font-medium">Config</div>
                <div className="flex justify-between gap-2">
                  <span className="text-[#A1A1A6]">Source</span>
                  <span className="font-mono text-[#EDEDED] truncate">{about.config_source}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[#A1A1A6]">Custom logo</span>
                  <span className={`font-mono ${about.has_custom_logo ? 'text-[#30A46C]' : 'text-[#71717A]'}`}>
                    {about.has_custom_logo ? 'persistent' : 'default'}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[#A1A1A6]">Timezone</span>
                  <span className="font-mono text-[#EDEDED]">{about.tz}</span>
                </div>
              </div>

              <div className="rounded-xl border border-white/[0.08] bg-[#111114] p-4 space-y-2">
                <div className="text-[#71717A] font-medium">Database</div>
                <div className="flex justify-between gap-2">
                  <span className="text-[#A1A1A6]">Engine</span>
                  <span className="font-mono text-[#EDEDED]">SQLite ({Math.round(about.db_size_bytes / 1024)} KB)</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[#A1A1A6]">Records</span>
                  <span className="font-mono tabular-nums text-[#EDEDED]">
                    {about.counts.alerts} alerts · {about.counts.channels} ch
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[#A1A1A6]">Folders / Sources</span>
                  <span className="font-mono tabular-nums text-[#EDEDED]">
                    {about.counts.folders} / {about.counts.sources}
                  </span>
                </div>
              </div>

              <div className="rounded-xl border border-white/[0.08] bg-[#111114] p-4 space-y-2">
                <div className="text-[#71717A] font-medium">Delivery</div>
                <div className="flex justify-between gap-2">
                  <span className="text-[#A1A1A6]">SMS / Signal</span>
                  <span className="font-mono text-[#EDEDED]">
                    {about.delivery.sms ? 'on' : 'off'} / {about.delivery.signal ? 'on' : 'off'}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[#A1A1A6]">Web Push</span>
                  <span className="font-mono tabular-nums text-[#EDEDED]">
                    {about.counts.push_subscriptions} device{about.counts.push_subscriptions === 1 ? '' : 's'}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[#A1A1A6]">Python</span>
                  <span className="font-mono text-[#EDEDED]">{about.python_version}</span>
                </div>
              </div>

              <div className="rounded-xl border border-white/[0.08] bg-[#111114] p-4 space-y-2">
                <div className="text-[#71717A] font-medium">Auth</div>
                <div className="flex justify-between gap-2">
                  <span className="text-[#A1A1A6]">Passkeys</span>
                  <span className="font-mono tabular-nums text-[#EDEDED]">{about.counts.passkeys} registered</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[#A1A1A6]">OIDC SSO</span>
                  <span className={`font-mono ${about.auth.oidc ? 'text-[#30A46C]' : 'text-[#71717A]'}`}>
                    {about.auth.oidc ? 'enabled' : 'disabled'}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[#A1A1A6]">Users</span>
                  <span className="font-mono tabular-nums text-[#EDEDED]">{about.counts.users}</span>
                </div>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-[#71717A]">
            <span>License: GNU {about?.license || 'AGPL-3.0'}</span>
            <div className="flex items-center gap-4">
              <a
                href={about?.changelog_url || 'https://github.com/Waddle-Tech/Rookery/blob/main/CHANGELOG.md'}
                target="_blank"
                rel="noreferrer"
                className="hover:text-[#EDEDED]"
              >
                Changelog
              </a>
              <a
                href={about?.repo_url || 'https://github.com/Waddle-Tech/Rookery'}
                target="_blank"
                rel="noreferrer"
                className="hover:text-[#EDEDED]"
              >
                GitHub
              </a>
              <a
                href={about?.release_url || 'https://github.com/Waddle-Tech/Rookery/releases'}
                target="_blank"
                rel="noreferrer"
                className="hover:text-[#EDEDED]"
              >
                Releases
              </a>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
