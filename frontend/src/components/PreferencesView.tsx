import React, { useEffect, useState } from 'react';
import { api, urlBase64ToUint8Array } from '../api';
import type { AlertRule, Channel, FolderItem, IgnoredRule, PushSubscriptionItem, Severity, User } from '../types';
import { Bell, Folder, MessageSquare, Pencil, Plus, Send, Smartphone, Trash2, X } from 'lucide-react';
import { FolderSelect } from './FolderSelect';

type PrefsTab = 'notifications' | 'channels' | 'rules' | 'ignored';

const MODE_COPY: Record<string, { label: string; explain: string; tip: string }> = {
  fallback: {
    label: 'If Push fails (0 devices)',
    explain: 'Only sends if Push reaches 0 devices.',
    tip: 'if Push fails (0 devices)',
  },
  critical_only: {
    label: 'Critical alerts',
    explain: 'Sends on critical alerts even if Push succeeds.',
    tip: 'critical alerts',
  },
  all: {
    label: 'All firing alerts',
    explain: 'Sends on all firing alerts.',
    tip: 'all firing alerts',
  },
  off: {
    label: 'Off',
    explain: 'Paused globally.',
    tip: 'paused globally',
  },
};

interface Props {
  user: User;
  channels: Channel[];
  delivery?: { push: boolean; sms: boolean; signal: boolean; signal_mode?: string; sms_mode?: string };
  onUserUpdated: (user: User) => void;
  onRefreshChannels: () => void;
  onRefreshDelivery?: () => void;
  onOpenAdminDelivery?: () => void;
  notify: (msg: string, isError?: boolean) => void;
}

export const PreferencesView: React.FC<Props> = ({
  user,
  channels,
  delivery = { push: true, sms: false, signal: false },
  onUserUpdated,
  onRefreshChannels,
  onRefreshDelivery,
  onOpenAdminDelivery,
  notify,
}) => {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const isIOS = /iPad|iPhone|iPod/.test(ua);
  const isIOSNonSafari = isIOS && /FxiOS|CriOS|EdgiOS|OPiOS/.test(ua);
  const isStandalone =
    typeof window !== 'undefined' &&
    (window.matchMedia('(display-mode: standalone)').matches ||
      (navigator as Navigator & { standalone?: boolean }).standalone === true);
  const defaultDeviceLabel = /iPad/.test(ua)
    ? 'iPad'
    : /iPhone|iPod/.test(ua)
      ? 'iPhone'
      : /Android/.test(ua)
        ? 'Android phone'
        : 'Desktop';

  const [tab, setTab] = useState<PrefsTab>('notifications');
  const [folders, setFolders] = useState<FolderItem[]>([]);
  const [newFolderName, setNewFolderName] = useState('');

  const [chName, setChName] = useState('');
  const [chSlug, setChSlug] = useState('');
  const [chColor, setChColor] = useState('#FF6B00');
  const [chDesc, setChDesc] = useState('');
  const [chFolder, setChFolder] = useState('');
  const [chSig, setChSig] = useState(false);
  const [chSms, setChSms] = useState(true);

  const [editChId, setEditChId] = useState<number | null>(null);
  const [editChName, setEditChName] = useState('');
  const [editChColor, setEditChColor] = useState('#FF6B00');
  const [editChDesc, setEditChDesc] = useState('');
  const [editChFolder, setEditChFolder] = useState('');
  const [editChSig, setEditChSig] = useState(false);
  const [editChSms, setEditChSms] = useState(true);

  const [rules, setRules] = useState<AlertRule[]>([]);
  const [ruleMatch, setRuleMatch] = useState('');
  const [ruleChId, setRuleChId] = useState('');
  const [ruleSev, setRuleSev] = useState<'' | 'info' | 'warn' | 'critical'>('');
  const [rulePush, setRulePush] = useState<'default' | 'force' | 'suppress'>('default');
  const [ruleSms, setRuleSms] = useState<'default' | 'force' | 'suppress'>('default');
  const [ruleSig, setRuleSig] = useState<'default' | 'force' | 'suppress'>('default');
  const [editRuleId, setEditRuleId] = useState<number | null>(null);
  const [editRuleMatch, setEditRuleMatch] = useState('');
  const [editRuleChId, setEditRuleChId] = useState('');
  const [editRuleSev, setEditRuleSev] = useState<'' | 'info' | 'warn' | 'critical'>('');
  const [editRulePush, setEditRulePush] = useState<'default' | 'force' | 'suppress'>('default');
  const [editRuleSms, setEditRuleSms] = useState<'default' | 'force' | 'suppress'>('default');
  const [editRuleSig, setEditRuleSig] = useState<'default' | 'force' | 'suppress'>('default');

  const startEditRule = (r: AlertRule) => {
    if (editRuleId === r.id) {
      setEditRuleId(null);
      return;
    }
    setEditRuleId(r.id);
    setEditRuleMatch(r.match_text);
    setEditRuleChId(r.channel_id ? String(r.channel_id) : '');
    setEditRuleSev((r.override_severity || '') as '' | 'info' | 'warn' | 'critical');
    setEditRulePush((r.push_action || 'default') as 'default' | 'force' | 'suppress');
    setEditRuleSms((r.sms_action || 'default') as 'default' | 'force' | 'suppress');
    setEditRuleSig((r.signal_action || 'default') as 'default' | 'force' | 'suppress');
  };

  const saveEditRule = async (id: number) => {
    if (!editRuleMatch.trim()) return;
    try {
      await api(`/api/v1/rules/${id}`, {
        method: 'PUT',
        body: JSON.stringify({
          match_text: editRuleMatch.trim(),
          channel_id: editRuleChId ? Number(editRuleChId) : null,
          override_severity: editRuleSev,
          push_action: editRulePush,
          sms_action: editRuleSms,
          signal_action: editRuleSig,
        }),
      });
      setEditRuleId(null);
      await loadRules();
      notify('Rule updated');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to update rule', true);
    }
  };

  const [subs, setSubs] = useState<PushSubscriptionItem[]>([]);
  const [ignoredRules, setIgnoredRules] = useState<IgnoredRule[]>([]);
  const [deviceLabel, setDeviceLabel] = useState(defaultDeviceLabel);
  const [signalNumber, setSignalNumber] = useState(user.signal_number || '');
  const [signalMode, setSignalMode] = useState(delivery.signal_mode || 'fallback');
  const [smsMode, setSmsMode] = useState(delivery.sms_mode || 'critical_only');
  const [quietEnabled, setQuietEnabled] = useState(user.quiet_enabled);

  useEffect(() => {
    if (delivery.signal_mode) setSignalMode(delivery.signal_mode);
  }, [delivery.signal_mode]);

  useEffect(() => {
    if (delivery.sms_mode) setSmsMode(delivery.sms_mode);
  }, [delivery.sms_mode]);
  const [quietStart, setQuietStart] = useState(user.quiet_start || '22:00');
  const [quietEnd, setQuietEnd] = useState(user.quiet_end || '07:00');
  const [allowCrit, setAllowCrit] = useState(user.quiet_allow_critical);
  const [pushBusy, setPushBusy] = useState(false);
  const [customMuteId, setCustomMuteId] = useState<number | null>(null);
  const [customMuteVal, setCustomMuteVal] = useState('30');
  const [customMuteUnit, setCustomMuteUnit] = useState<'m' | 'h'>('m');

  const loadSubs = async () => {
    try {
      const res = await api<{ subscriptions: PushSubscriptionItem[] }>('/api/v1/push/subscriptions');
      setSubs(res.subscriptions);
    } catch {
      // ignore
    }
  };

  const loadIgnored = async () => {
    try {
      const res = await api<{ rules: IgnoredRule[] }>('/api/v1/ignored');
      setIgnoredRules(res.rules);
    } catch {
      // ignore
    }
  };

  const removeIgnored = async (id: number) => {
    try {
      await api(`/api/v1/ignored/${id}`, { method: 'DELETE' });
      await loadIgnored();
      notify('Rule removed');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to remove rule', true);
    }
  };

  const loadFolders = async () => {
    try {
      const res = await api<{ folders: FolderItem[] }>('/api/v1/folders');
      setFolders(res.folders);
    } catch {
      // ignore
    }
  };

  const loadRules = async () => {
    try {
      const res = await api<{ rules: AlertRule[] }>('/api/v1/rules');
      setRules(res.rules);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    loadSubs();
    loadIgnored();
    loadFolders();
    loadRules();
  }, []);

  const createRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ruleMatch.trim()) return;
    try {
      await api('/api/v1/rules', {
        method: 'POST',
        body: JSON.stringify({
          channel_id: ruleChId ? Number(ruleChId) : null,
          match_text: ruleMatch.trim(),
          override_severity: ruleSev,
          push_action: rulePush,
          sms_action: ruleSms,
          signal_action: ruleSig,
        }),
      });
      setRuleMatch('');
      setRuleSev('');
      setRulePush('default');
      setRuleSms('default');
      setRuleSig('default');
      await loadRules();
      notify('Routing rule added');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to add rule', true);
    }
  };

  const deleteRule = async (id: number) => {
    try {
      await api(`/api/v1/rules/${id}`, { method: 'DELETE' });
      await loadRules();
      notify('Routing rule removed');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to remove rule', true);
    }
  };

  const folderNames = folders.map((f) => f.name);

  const createFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newFolderName.trim();
    if (!name) return;
    try {
      await api('/api/v1/admin/folders', {
        method: 'POST',
        body: JSON.stringify({ name }),
      });
      setNewFolderName('');
      await loadFolders();
      notify('Folder created');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to create folder', true);
    }
  };

  const deleteFolder = async (id: number) => {
    try {
      await api(`/api/v1/admin/folders/${id}`, { method: 'DELETE' });
      await Promise.all([loadFolders(), onRefreshChannels()]);
      notify('Folder removed');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to remove folder', true);
    }
  };

  const createChannel = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api('/api/v1/admin/channels', {
        method: 'POST',
        body: JSON.stringify({
          name: chName,
          slug: chSlug,
          color: chColor,
          description: chDesc,
          folder: chFolder.trim(),
          signal_fallback: chSig,
          sms_enabled: chSms,
        }),
      });
      setChName('');
      setChSlug('');
      setChDesc('');
      setChFolder('');
      setChSig(false);
      setChSms(true);
      await Promise.all([loadFolders(), onRefreshChannels()]);
      notify('Channel created');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to create channel', true);
    }
  };

  const startEditChannel = (ch: Channel) => {
    if (editChId === ch.id) {
      setEditChId(null);
      return;
    }
    setEditChId(ch.id);
    setEditChName(ch.name);
    setEditChColor(ch.color);
    setEditChDesc(ch.description);
    setEditChFolder(ch.folder || '');
    setEditChSig(ch.signal_fallback);
    setEditChSms(ch.sms_enabled ?? true);
  };

  const saveEditChannel = async (id: number) => {
    try {
      await api(`/api/v1/admin/channels/${id}`, {
        method: 'PUT',
        body: JSON.stringify({
          name: editChName.trim(),
          color: editChColor,
          description: editChDesc.trim(),
          folder: editChFolder.trim(),
          signal_fallback: editChSig,
          sms_enabled: editChSms,
        }),
      });
      setEditChId(null);
      await Promise.all([loadFolders(), onRefreshChannels()]);
      notify('Channel updated');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to update channel', true);
    }
  };

  const deleteChannel = async (id: number) => {
    try {
      await api(`/api/v1/admin/channels/${id}`, { method: 'DELETE' });
      await Promise.all([loadFolders(), onRefreshChannels()]);
      notify('Channel deleted');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Delete failed', true);
    }
  };

  const enablePush = async () => {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
      if (isIOSNonSafari) {
        notify('Open Rookery in Safari on iOS, tap Share → Add to Home Screen, then enable push from the Home Screen icon', true);
      } else if (isIOS && !isStandalone) {
        notify('Tap Share → Add to Home Screen in Safari, then open Rookery from your Home Screen to enable push', true);
      } else {
        notify('Push notifications are not supported in this browser', true);
      }
      return;
    }
    setPushBusy(true);
    try {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') {
        notify('Notification permission denied', true);
        return;
      }
      const { public_key } = await api<{ public_key: string }>('/api/v1/push/vapid-public-key');
      const reg = await navigator.serviceWorker.ready;
      const appServerKey = urlBase64ToUint8Array(public_key);
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: appServerKey.buffer as ArrayBuffer,
      });
      const json = sub.toJSON();
      await api('/api/v1/push/subscribe', {
        method: 'POST',
        body: JSON.stringify({
          endpoint: json.endpoint,
          keys: json.keys,
          device_label: deviceLabel || 'Device',
        }),
      });
      notify('Push enabled on this device');
      await loadSubs();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to enable push', true);
    } finally {
      setPushBusy(false);
    }
  };

  const testPush = async () => {
    try {
      const res = await api<{ sent: number; failed: number }>('/api/v1/push/test', {
        method: 'POST',
      });
      notify(`Test push sent (${res.sent} ok, ${res.failed} failed)`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Push test failed', true);
    }
  };

  const removeSub = async (id: number) => {
    await api(`/api/v1/push/subscriptions/${id}`, { method: 'DELETE' });
    await loadSubs();
    notify('Device removed');
  };

  const savePrefs = async () => {
    try {
      const res = await api<{ user: User }>('/api/v1/me/preferences', {
        method: 'PUT',
        body: JSON.stringify({
          signal_number: signalNumber,
          quiet_enabled: quietEnabled,
          quiet_start: quietStart,
          quiet_end: quietEnd,
          quiet_allow_critical: allowCrit,
        }),
      });
      onUserUpdated(res.user);
      notify('Preferences saved');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save preferences', true);
    }
  };

  const saveSignalSettings = async () => {
    try {
      const res = await api<{ user: User }>('/api/v1/me/preferences', {
        method: 'PUT',
        body: JSON.stringify({
          signal_number: signalNumber,
          quiet_enabled: quietEnabled,
          quiet_start: quietStart,
          quiet_end: quietEnd,
          quiet_allow_critical: allowCrit,
        }),
      });
      onUserUpdated(res.user);
      if (user.role === 'admin') {
        await api('/api/v1/admin/settings', {
          method: 'PUT',
          body: JSON.stringify({ signal_mode: signalMode }),
        });
        onRefreshDelivery?.();
      }
      notify('Signal settings saved');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save Signal settings', true);
    }
  };

  const saveSmsSettings = async () => {
    if (user.role !== 'admin') return;
    try {
      await api('/api/v1/admin/settings', {
        method: 'PUT',
        body: JSON.stringify({ sms_mode: smsMode }),
      });
      onRefreshDelivery?.();
      notify('SMS settings saved');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save SMS settings', true);
    }
  };

  const updateChannel = async (
    chId: number,
    patch: { subscribed?: boolean; min_severity?: Severity; mute_minutes?: number }
  ) => {
    await api(`/api/v1/me/channels/${chId}`, {
      method: 'PUT',
      body: JSON.stringify(patch),
    });
    onRefreshChannels();
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h1 className="text-xl font-medium tracking-tight text-[#EDEDED]">Preferences</h1>
        <p className="text-[13px] text-[#71717A] mt-0.5">
          Notifications, channels, folders, and ignored alerts
        </p>
      </div>

      <div className="flex gap-2 overflow-x-auto pb-1 no-scrollbar border-b border-white/[0.08]">
        {([
          { id: 'notifications', label: 'Notifications' },
          { id: 'channels', label: 'Channels' },
          { id: 'rules', label: 'Rules' },
          { id: 'ignored', label: 'Ignored' },
        ] as { id: PrefsTab; label: string }[]).map((t) => {
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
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

      {/* NOTIFICATIONS */}
      {tab === 'notifications' && (
        <div className="space-y-6 max-w-3xl">
      {/* Web Push */}
      <section className="bg-[#111114] border border-white/[0.08] rounded-xl p-5 space-y-4">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-sm font-medium text-[#EDEDED]">Push notifications</h2>
            <p className="text-[13px] text-[#71717A] mt-1">
              Install Rookery to your home screen, then enable push to receive alerts when closed
            </p>
          </div>
          {subs.length > 0 && (
            <span className="shrink-0 font-mono text-xs text-[#4CC38A] tabular-nums">
              {subs.length} active
            </span>
          )}
        </div>

        {isIOS && !isStandalone && (
          <p className="text-xs text-[#A1A1A6] bg-black/50 border border-white/[0.08] rounded-lg px-3 py-2.5">
            {isIOSNonSafari ? (
              <>
                On iPhone/iPad, Apple requires <strong className="text-[#EDEDED]">Safari</strong> for Web Push (third-party browsers like Firefox for iOS cannot install push PWAs). Open this URL in Safari, tap <strong className="text-[#EDEDED]">Share → Add to Home Screen</strong>, then launch Rookery from your Home Screen.
              </>
            ) : (
              <>
                On iPhone/iPad (iOS 16.4+), tap <strong className="text-[#EDEDED]">Share → Add to Home Screen</strong> in Safari, then open Rookery from your Home Screen to enable push notifications.
              </>
            )}
          </p>
        )}

        <div className="flex flex-wrap gap-2">
          <input
            type="text"
            value={deviceLabel}
            onChange={(e) => setDeviceLabel(e.target.value)}
            placeholder="Device label"
            className="flex-1 min-w-[180px] h-9 bg-black border border-white/[0.08] rounded-lg px-3 text-[13px] text-[#EDEDED] placeholder-[#71717A] focus:outline-none focus:border-[#FF6B00] transition-colors duration-150"
          />
          <button
            onClick={enablePush}
            disabled={pushBusy}
            className="h-9 bg-[#FF6B00] hover:bg-[#e55f00] disabled:opacity-60 text-black font-medium text-[13px] px-4 rounded-lg transition-colors duration-150 active:scale-[0.98] cursor-pointer"
          >
            {pushBusy ? 'Enabling' : 'Enable on this device'}
          </button>
          {subs.length > 0 && (
            <button
              onClick={testPush}
              className="h-9 bg-[#18181C] hover:bg-white/[0.08] border border-white/[0.08] text-[#EDEDED] text-[13px] font-medium px-3 rounded-lg transition-colors duration-150 cursor-pointer"
            >
              Test push
            </button>
          )}
        </div>

        {subs.length > 0 && (
          <div className="space-y-2 pt-3 border-t border-white/[0.06]">
            {subs.map((s) => (
              <div
                key={s.id}
                className="flex items-center justify-between gap-3 bg-black/50 border border-white/[0.06] rounded-lg px-3 py-2"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <Smartphone className="w-4 h-4 text-[#71717A] shrink-0" strokeWidth={1.5} />
                  <div className="min-w-0">
                    <div className="text-[13px] font-medium text-[#EDEDED] truncate">{s.device_label}</div>
                    <div className="font-mono text-xs text-[#71717A]">
                      {s.last_success_at
                        ? `Delivered ${new Date(s.last_success_at).toLocaleString()}`
                        : 'Pending first test push'}
                    </div>
                  </div>
                </div>
                <button
                  onClick={() => removeSub(s.id)}
                  aria-label="Remove device"
                  className="text-[#71717A] hover:text-[#E5484D] p-1 transition-colors duration-150 cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" strokeWidth={1.5} />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Signal */}
      <section className="bg-[#111114] border border-white/[0.08] rounded-xl p-5 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-sm font-medium text-[#EDEDED]">Signal</h2>
          <span className="text-xs text-[#71717A]">{delivery.signal ? 'Configured' : 'Not configured'}</span>
        </div>

        <div className="grid sm:grid-cols-2 gap-3">
          <div className="min-w-0">
            <label className="block text-xs text-[#71717A] mb-1">Mode</label>
            {user.role === 'admin' ? (
              <select
                value={signalMode}
                onChange={(e) => setSignalMode(e.target.value)}
                className="w-full h-9 bg-black border border-white/[0.08] rounded-lg px-3 text-[13px] text-[#EDEDED] focus:outline-none focus:border-[#FF6B00] transition-colors duration-150"
              >
                <option value="fallback">If Push fails (0 devices)</option>
                <option value="critical_only">Critical alerts</option>
                <option value="all">All firing alerts</option>
                <option value="off">Off</option>
              </select>
            ) : (
              <div className="h-9 flex items-center bg-black border border-white/[0.08] rounded-lg px-3 text-[13px] text-[#A1A1A6]">
                {(MODE_COPY[signalMode] || MODE_COPY.fallback).label}
              </div>
            )}
          </div>
          <div className="min-w-0">
            <label className="block text-xs text-[#71717A] mb-1">Your Signal number</label>
            <input
              type="tel"
              value={signalNumber}
              onChange={(e) => setSignalNumber(e.target.value)}
              placeholder="+15551234567"
              className="w-full h-9 bg-black border border-white/[0.08] rounded-lg px-3 text-[13px] font-mono text-[#EDEDED] placeholder-[#71717A] focus:outline-none focus:border-[#FF6B00]"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
          <p className="text-xs text-[#71717A]">
            {delivery.signal
              ? (MODE_COPY[signalMode] || MODE_COPY.fallback).explain
              : 'Signal is not configured.'}
          </p>
          <button
            type="button"
            onClick={saveSignalSettings}
            className="h-8 bg-[#18181C] hover:bg-white/[0.08] border border-white/[0.08] text-[#EDEDED] font-medium text-xs px-3.5 rounded-lg transition-colors duration-150 cursor-pointer"
          >
            Save
          </button>
        </div>
      </section>

      {/* SMS */}
      <section className="bg-[#111114] border border-white/[0.08] rounded-xl p-5 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <h2 className="text-sm font-medium text-[#EDEDED]">SMS</h2>
            <span className="text-xs text-[#71717A]">{delivery.sms ? 'Configured' : 'Not configured'}</span>
          </div>
          {user.role === 'admin' && onOpenAdminDelivery && (
            <button
              type="button"
              onClick={onOpenAdminDelivery}
              className="text-xs text-[#71717A] hover:text-[#EDEDED] underline cursor-pointer shrink-0"
            >
              Gateway settings
            </button>
          )}
        </div>

        <div className="max-w-sm min-w-0">
          <label className="block text-xs text-[#71717A] mb-1">Mode</label>
          {user.role === 'admin' ? (
            <select
              value={smsMode}
              disabled={!delivery.sms}
              onChange={(e) => setSmsMode(e.target.value)}
              className="w-full h-9 bg-black border border-white/[0.08] rounded-lg px-3 text-[13px] text-[#EDEDED] disabled:opacity-50 focus:outline-none focus:border-[#FF6B00] transition-colors duration-150"
            >
              <option value="critical_only">Critical alerts</option>
              <option value="fallback">If Push fails (0 devices)</option>
              <option value="all">All firing alerts</option>
              <option value="off">Off</option>
            </select>
          ) : (
            <div className="h-9 flex items-center bg-black border border-white/[0.08] rounded-lg px-3 text-[13px] text-[#A1A1A6]">
              {delivery.sms ? (MODE_COPY[smsMode] || MODE_COPY.critical_only).label : 'Direct SMS is not configured'}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
          <p className="text-xs text-[#71717A]">
            {delivery.sms
              ? (MODE_COPY[smsMode] || MODE_COPY.critical_only).explain
              : 'Enable in Admin → Delivery.'}
          </p>
          {user.role === 'admin' && delivery.sms && (
            <button
              type="button"
              onClick={saveSmsSettings}
              className="h-8 bg-[#18181C] hover:bg-white/[0.08] border border-white/[0.08] text-[#EDEDED] font-medium text-xs px-3.5 rounded-lg transition-colors duration-150 cursor-pointer"
            >
              Save
            </button>
          )}
        </div>
      </section>

      {/* Quiet Hours */}
      <section className="bg-[#111114] border border-white/[0.08] rounded-xl p-5 space-y-4">
        <div>
          <h2 className="text-sm font-medium text-[#EDEDED]">Quiet hours</h2>
          <p className="text-xs text-[#71717A] mt-0.5">Mute non-critical Push overnight.</p>
        </div>

        <label className="flex items-center gap-2.5 text-[13px] text-[#A1A1A6] cursor-pointer">
          <input
            type="checkbox"
            checked={quietEnabled}
            onChange={(e) => setQuietEnabled(e.target.checked)}
            className="accent-[#FF6B00]"
          />
          Enable quiet hours
        </label>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          <div>
            <label className="block text-xs text-[#71717A] mb-1">Start</label>
            <input
              type="time"
              value={quietStart}
              onChange={(e) => setQuietStart(e.target.value)}
              className="w-full h-9 bg-black border border-white/[0.08] rounded-lg px-3 text-[13px] font-mono text-[#EDEDED] focus:outline-none focus:border-[#FF6B00]"
            />
          </div>
          <div>
            <label className="block text-xs text-[#71717A] mb-1">End</label>
            <input
              type="time"
              value={quietEnd}
              onChange={(e) => setQuietEnd(e.target.value)}
              className="w-full h-9 bg-black border border-white/[0.08] rounded-lg px-3 text-[13px] font-mono text-[#EDEDED] focus:outline-none focus:border-[#FF6B00]"
            />
          </div>
          <label className="col-span-2 sm:col-span-1 flex items-center gap-2 text-[13px] text-[#A1A1A6] self-end pb-2 cursor-pointer">
            <input
              type="checkbox"
              checked={allowCrit}
              onChange={(e) => setAllowCrit(e.target.checked)}
              className="accent-[#FF6B00]"
            />
            Allow critical
          </label>
        </div>

        <div className="flex justify-end">
          <button
            type="button"
            onClick={savePrefs}
            className="h-8 bg-[#18181C] hover:bg-white/[0.08] border border-white/[0.08] text-[#EDEDED] font-medium text-xs px-3.5 rounded-lg transition-colors duration-150 cursor-pointer"
          >
            Save
          </button>
        </div>
      </section>
        </div>
      )}

      {/* CHANNELS & FOLDERS */}
      {tab === 'channels' && (
        <div className="space-y-5">
          {user.role === 'admin' && (
            <>
              <form onSubmit={createFolder} className="bg-[#111114] border border-white/[0.08] rounded-xl p-5 space-y-3">
                <h2 className="text-sm font-medium text-[#EDEDED]">Folders</h2>
                <div className="flex flex-wrap gap-2">
                  <input
                    type="text"
                    value={newFolderName}
                    onChange={(e) => setNewFolderName(e.target.value)}
                    placeholder="New folder name"
                    maxLength={40}
                    className="flex-1 min-w-[180px] h-9 bg-black border border-white/[0.08] rounded-lg px-3 text-[13px] text-[#EDEDED] placeholder-[#71717A] focus:outline-none focus:border-[#FF6B00]"
                  />
                  <button
                    type="submit"
                    className="h-9 inline-flex items-center gap-1.5 bg-[#18181C] hover:bg-white/[0.08] border border-white/[0.08] text-[#EDEDED] text-[13px] font-medium px-4 rounded-lg cursor-pointer"
                  >
                    <Plus className="w-4 h-4" strokeWidth={1.5} />
                    Add folder
                  </button>
                </div>
                {folders.length > 0 && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    {folders.map((f) => (
                      <span
                        key={f.id}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-black border border-white/[0.08] text-xs text-[#D4D4D8]"
                      >
                        <Folder className="w-3.5 h-3.5 text-[#71717A]" strokeWidth={1.5} />
                        <span>{f.name}</span>
                        <span className="font-mono text-[#71717A] tabular-nums">{f.channel_count}</span>
                        <button
                          type="button"
                          onClick={() => deleteFolder(f.id)}
                          aria-label={`Delete folder ${f.name}`}
                          className="text-[#71717A] hover:text-[#E5484D] ml-0.5 cursor-pointer"
                        >
                          <X className="w-3 h-3" strokeWidth={1.5} />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </form>

              <form onSubmit={createChannel} className="bg-[#111114] border border-white/[0.08] rounded-xl p-5 space-y-3 overflow-visible">
                <h2 className="text-sm font-medium text-[#EDEDED]">Create channel</h2>
                <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <input
                    type="text"
                    required
                    value={chName}
                    onChange={(e) => {
                      setChName(e.target.value);
                      if (!chSlug) setChSlug(e.target.value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''));
                    }}
                    placeholder="Name"
                    className="h-9 bg-black border border-white/[0.08] rounded-lg px-3 text-[13px] text-[#EDEDED] placeholder-[#71717A] focus:outline-none focus:border-[#FF6B00]"
                  />
                  <input
                    type="text"
                    required
                    value={chSlug}
                    onChange={(e) => setChSlug(e.target.value.toLowerCase())}
                    placeholder="slug"
                    className="h-9 bg-black border border-white/[0.08] rounded-lg px-3 text-[13px] font-mono text-[#EDEDED] placeholder-[#71717A] focus:outline-none focus:border-[#FF6B00]"
                  />
                  <FolderSelect
                    value={chFolder}
                    onChange={setChFolder}
                    options={folderNames}
                  />
                  <input
                    type="text"
                    value={chDesc}
                    onChange={(e) => setChDesc(e.target.value)}
                    placeholder="Description"
                    className="h-9 bg-black border border-white/[0.08] rounded-lg px-3 text-[13px] text-[#EDEDED] placeholder-[#71717A] focus:outline-none focus:border-[#FF6B00]"
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <div className="flex items-center gap-3">
                    <input
                      type="color"
                      value={chColor}
                      onChange={(e) => setChColor(e.target.value)}
                      className="w-9 h-9 bg-black border border-white/[0.08] rounded-lg cursor-pointer p-0.5"
                    />
                    {delivery.signal ? (
                      <label className="flex items-center gap-1.5 text-xs text-[#A1A1A6] cursor-pointer">
                        <input type="checkbox" checked={chSig} onChange={(e) => setChSig(e.target.checked)} className="accent-[#FF6B00]" />
                        Signal
                      </label>
                    ) : (
                      <span className="text-xs text-[#71717A]">Signal is not configured</span>
                    )}
                    {delivery.sms ? (
                      <label className="flex items-center gap-1.5 text-xs text-[#A1A1A6] cursor-pointer">
                        <input type="checkbox" checked={chSms} onChange={(e) => setChSms(e.target.checked)} className="accent-[#FF6B00]" />
                        SMS
                      </label>
                    ) : (
                      <span className="text-xs text-[#71717A]">Direct SMS is not configured</span>
                    )}
                  </div>
                  <button
                    type="submit"
                    className="h-9 inline-flex items-center gap-1.5 bg-[#FF6B00] hover:bg-[#e55f00] text-black text-[13px] font-medium px-4 rounded-lg cursor-pointer"
                  >
                    <Plus className="w-4 h-4" strokeWidth={1.5} />
                    Add channel
                  </button>
                </div>
              </form>
            </>
          )}

          <div className="space-y-2.5">
            {channels.map((ch) => {
              const muted = Boolean(ch.muted_until && new Date(ch.muted_until).getTime() > Date.now());
              const subbed = ch.subscribed ?? true;
              const curSev = ch.min_severity || 'info';
              const showCustom = !muted && customMuteId === ch.id;
              const isEditing = editChId === ch.id;
              return (
                <div
                  key={ch.id}
                  className={`relative rounded-xl bg-[#111114] border border-white/[0.08] ${
                    isEditing ? 'overflow-visible z-20' : ''
                  }`}
                >
                  <div
                    className="absolute left-0 top-0 bottom-0 w-0.5 rounded-l-xl"
                    style={{ backgroundColor: isEditing ? editChColor : ch.color }}
                  />

                  {/* Header strip */}
                  <div className="flex flex-wrap items-center justify-between gap-2 px-4 pl-5 py-2.5 bg-white/[0.025] border-b border-white/[0.06] rounded-t-xl">
                    <div className="min-w-0 flex items-center gap-2 flex-wrap">
                      <span className="text-[13px] font-medium text-[#EDEDED] truncate">{ch.name}</span>
                      <span className="font-mono text-xs text-[#71717A] shrink-0">{ch.slug}</span>
                      {ch.folder && (
                        <span className="inline-flex items-center gap-1 text-xs px-1.5 py-0.5 rounded bg-white/[0.05] border border-white/[0.08] text-[#A1A1A6]">
                          <Folder className="w-3 h-3 text-[#71717A]" strokeWidth={1.5} />
                          {ch.folder}
                        </span>
                      )}
                      {muted && (
                        <span className="shrink-0 font-mono text-xs text-[#FF6B00] tabular-nums">
                          Muted until {new Date(ch.muted_until!).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2 shrink-0 flex-wrap">
                      {(() => {
                        if (isEditing && user.role === 'admin') {
                          const toggleCls = (on: boolean) =>
                            on
                              ? 'bg-[#FF6B00]/15 border border-[#FF6B00]/40 text-[#FF6B00] hover:bg-[#FF6B00]/25'
                              : 'bg-black/40 border border-white/[0.06] text-[#71717A] hover:text-[#A1A1A6] line-through';
                          return (
                            <span className="flex items-center gap-1 mr-1">
                              <button
                                type="button"
                                onClick={() => updateChannel(ch.id, { subscribed: !subbed })}
                                data-tip={subbed ? 'Disable Push for channel' : 'Enable Push for channel'}
                                data-tip-align="right"
                                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded font-mono text-xs transition-colors duration-150 cursor-pointer ${toggleCls(subbed)}`}
                              >
                                <Bell className="w-3 h-3 shrink-0" strokeWidth={1.6} />
                                Push
                              </button>
                              {delivery.sms ? (
                                <button
                                  type="button"
                                  onClick={() => setEditChSms((v) => !v)}
                                  data-tip={editChSms ? 'Disable SMS for channel' : 'Enable SMS for channel'}
                                  data-tip-align="right"
                                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded font-mono text-xs transition-colors duration-150 cursor-pointer ${toggleCls(editChSms)}`}
                                >
                                  <MessageSquare className="w-3 h-3 shrink-0" strokeWidth={1.6} />
                                  SMS
                                </button>
                              ) : (
                                <span
                                  data-tip="SMS · not configured"
                                  data-tip-align="right"
                                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded font-mono text-xs border border-transparent text-[#71717A] opacity-40"
                                >
                                  <MessageSquare className="w-3 h-3 shrink-0" strokeWidth={1.6} />
                                  SMS
                                </span>
                              )}
                              {delivery.signal ? (
                                <button
                                  type="button"
                                  onClick={() => setEditChSig((v) => !v)}
                                  data-tip={editChSig ? 'Disable Signal for channel' : 'Enable Signal for channel'}
                                  data-tip-align="right"
                                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded font-mono text-xs transition-colors duration-150 cursor-pointer ${toggleCls(editChSig)}`}
                                >
                                  <Send className="w-3 h-3 shrink-0" strokeWidth={1.6} />
                                  Signal
                                </button>
                              ) : (
                                <span
                                  data-tip="Signal · not configured"
                                  data-tip-align="right"
                                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded font-mono text-xs border border-transparent text-[#71717A] opacity-40"
                                >
                                  <Send className="w-3 h-3 shrink-0" strokeWidth={1.6} />
                                  Signal
                                </span>
                              )}
                            </span>
                          );
                        }
                        const effSigMode = delivery.signal_mode || 'fallback';
                        const effSmsMode = delivery.sms_mode || 'critical_only';
                        const sigActive = delivery.signal && ch.signal_fallback && effSigMode !== 'off';
                        const smsActive = delivery.sms && (ch.sms_enabled ?? true) && effSmsMode !== 'off';
                        const badgeCls = (on: boolean) =>
                          on
                            ? 'bg-black/60 border border-white/[0.1] text-[#EDEDED]'
                            : 'border border-transparent text-[#71717A] opacity-40';
                        const pushTip = subbed ? 'Push · active' : 'Push · muted';
                        const smsTip = !delivery.sms
                          ? 'SMS · not configured'
                          : !(ch.sms_enabled ?? true)
                            ? 'SMS · off for channel'
                            : `SMS · ${(MODE_COPY[effSmsMode] || MODE_COPY.critical_only).tip}`;
                        const sigTip = !delivery.signal
                          ? 'Signal · not configured'
                          : !ch.signal_fallback
                            ? 'Signal · off for channel'
                            : `Signal · ${(MODE_COPY[effSigMode] || MODE_COPY.fallback).tip}`;
                        return (
                          <span className="flex items-center gap-1 mr-1">
                            <span
                              data-tip={pushTip}
                              data-tip-align="right"
                              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded font-mono text-xs ${badgeCls(subbed)}`}
                            >
                              <Bell className="w-3 h-3 shrink-0" strokeWidth={1.6} />
                              Push
                            </span>
                            <span
                              data-tip={smsTip}
                              data-tip-align="right"
                              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded font-mono text-xs ${badgeCls(smsActive)}`}
                            >
                              <MessageSquare className="w-3 h-3 shrink-0" strokeWidth={1.6} />
                              SMS
                            </span>
                            <span
                              data-tip={sigTip}
                              data-tip-align="right"
                              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded font-mono text-xs ${badgeCls(sigActive)}`}
                            >
                              <Send className="w-3 h-3 shrink-0" strokeWidth={1.6} />
                              Signal
                            </span>
                          </span>
                        );
                      })()}
                      {user.role === 'admin' && (
                        <>
                          {isEditing && (
                            <button
                              type="button"
                              onClick={() => saveEditChannel(ch.id)}
                              className="h-7 px-2.5 rounded-md bg-[#FF6B00] hover:bg-[#e55f00] text-black text-xs font-medium transition-colors duration-150 cursor-pointer"
                            >
                              Save
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => startEditChannel(ch)}
                            aria-label={isEditing ? `Cancel editing ${ch.name}` : `Edit ${ch.name}`}
                            data-tip={isEditing ? 'Cancel editing' : 'Edit channel'}
                            data-tip-align="right"
                            className={`w-7 h-7 rounded-md inline-flex items-center justify-center transition-colors duration-150 cursor-pointer ${
                              isEditing
                                ? 'bg-[#FF6B00]/15 text-[#FF6B00]'
                                : 'text-[#A1A1A6] hover:text-[#EDEDED] hover:bg-white/[0.08]'
                            }`}
                          >
                            <Pencil className="w-3.5 h-3.5" strokeWidth={1.5} />
                          </button>
                          {ch.slug !== 'general' && (
                            <button
                              type="button"
                              onClick={() => deleteChannel(ch.id)}
                              aria-label={`Delete ${ch.name}`}
                              data-tip="Delete channel"
                              data-tip-align="right"
                              className="w-7 h-7 rounded-md inline-flex items-center justify-center text-[#71717A] hover:text-[#E5484D] hover:bg-[#E5484D]/10 transition-colors duration-150 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                            </button>
                          )}
                        </>
                      )}
                      <button
                        type="button"
                        role="switch"
                        aria-checked={subbed}
                        aria-label={`Toggle ${ch.name}`}
                        onClick={() => updateChannel(ch.id, { subscribed: !subbed })}
                        className={`relative shrink-0 w-9 h-5 rounded-full transition-colors duration-150 cursor-pointer ${
                          subbed ? 'bg-[var(--wt-accent)]' : 'bg-[#27272A]'
                        }`}
                      >
                        <span
                          className={`block w-3.5 h-3.5 rounded-full bg-white transition-transform duration-150 ${
                            subbed ? 'translate-x-[18px]' : 'translate-x-[3px]'
                          }`}
                        />
                      </button>
                    </div>
                  </div>

                  {/* Body: inline edit OR notification controls */}
                  <div className="p-3.5 pl-5 space-y-3">
                    {isEditing && user.role === 'admin' && (
                      <div className="space-y-3 pb-3 border-b border-white/[0.06]">
                        <div className="flex items-center gap-2">
                          <input
                            type="color"
                            value={editChColor}
                            onChange={(e) => setEditChColor(e.target.value)}
                            className="w-9 h-9 bg-black border border-white/[0.08] rounded-lg cursor-pointer shrink-0 p-0.5"
                          />
                          <input
                            type="text"
                            value={editChName}
                            onChange={(e) => setEditChName(e.target.value)}
                            placeholder="Channel name"
                            maxLength={40}
                            className="flex-1 min-w-0 h-9 bg-black border border-white/[0.08] rounded-lg px-3 text-[13px] text-[#EDEDED] focus:outline-none focus:border-[#FF6B00]"
                          />
                        </div>
                        <div className="grid sm:grid-cols-2 gap-2">
                          <FolderSelect
                            value={editChFolder}
                            onChange={setEditChFolder}
                            options={folderNames}
                          />
                          <input
                            type="text"
                            value={editChDesc}
                            onChange={(e) => setEditChDesc(e.target.value)}
                            placeholder="Description"
                            maxLength={200}
                            className="w-full h-9 bg-black border border-white/[0.08] rounded-lg px-3 text-[13px] text-[#EDEDED] placeholder-[#71717A] focus:outline-none focus:border-[#FF6B00]"
                          />
                        </div>
                      </div>
                    )}

                    {/* 2x2 notification controls grid */}
                    <div className="grid grid-cols-2 gap-3">
                      <div className="min-w-0">
                        <div className="text-xs text-[#71717A] mb-1.5">Severity</div>
                        <div className="inline-flex flex-wrap p-0.5 rounded-lg bg-black border border-white/[0.08]">
                          {([
                            ['info', 'Info+'],
                            ['warn', 'Warn+'],
                            ['critical', 'Crit'],
                          ] as [Severity, string][]).map(([val, label]) => (
                            <button
                              key={val}
                              type="button"
                              onClick={() => updateChannel(ch.id, { min_severity: val })}
                              className={`h-7 px-2 rounded-md text-xs font-medium transition-colors duration-150 cursor-pointer ${
                                curSev === val
                                  ? 'bg-[#18181C] text-[#EDEDED]'
                                  : 'text-[#71717A] hover:text-[#A1A1A6]'
                              }`}
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="min-w-0">
                        <div className="text-xs text-[#71717A] mb-1.5">Mute</div>
                        {muted ? (
                          <button
                            type="button"
                            onClick={() => updateChannel(ch.id, { mute_minutes: 0 })}
                            className="h-8 px-3 rounded-lg bg-[#FF6B00]/15 text-[#FF6B00] text-xs font-medium hover:bg-[#FF6B00]/25 transition-colors duration-150 cursor-pointer"
                          >
                            Unmute
                          </button>
                        ) : (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setCustomMuteId(null);
                                updateChannel(ch.id, { mute_minutes: 60 });
                              }}
                              className="h-8 px-2 rounded-lg bg-[#18181C] border border-white/[0.06] font-mono text-xs text-[#A1A1A6] hover:text-[#EDEDED] tabular-nums transition-colors duration-150 cursor-pointer"
                            >
                              1h
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setCustomMuteId(null);
                                updateChannel(ch.id, { mute_minutes: 480 });
                              }}
                              className="h-8 px-2 rounded-lg bg-[#18181C] border border-white/[0.06] font-mono text-xs text-[#A1A1A6] hover:text-[#EDEDED] tabular-nums transition-colors duration-150 cursor-pointer"
                            >
                              8h
                            </button>
                            <button
                              type="button"
                              onClick={() => setCustomMuteId(showCustom ? null : ch.id)}
                              className={`h-8 px-2 rounded-lg border text-xs transition-colors duration-150 cursor-pointer ${
                                showCustom
                                  ? 'bg-[#FF6B00]/15 border-[#FF6B00]/40 text-[#FF6B00]'
                                  : 'bg-[#18181C] border-white/[0.06] text-[#A1A1A6] hover:text-[#EDEDED]'
                              }`}
                            >
                              Custom
                            </button>
                          </div>
                        )}
                      </div>
                    </div>

                    {showCustom && (
                      <div className="flex items-center gap-2 pt-3 border-t border-white/[0.06]">
                        <input
                          type="number"
                          min={1}
                          max={10080}
                          value={customMuteVal}
                          onChange={(e) => setCustomMuteVal(e.target.value)}
                          className="w-16 h-8 bg-black border border-white/[0.08] rounded-lg px-2 font-mono text-xs text-[#EDEDED] tabular-nums focus:outline-none focus:border-[#FF6B00]"
                        />
                        <select
                          value={customMuteUnit}
                          onChange={(e) => setCustomMuteUnit(e.target.value as 'm' | 'h')}
                          className="h-8 bg-black border border-white/[0.08] rounded-lg px-2 text-xs text-[#EDEDED] focus:outline-none focus:border-[#FF6B00]"
                        >
                          <option value="m">min</option>
                          <option value="h">hr</option>
                        </select>
                        <button
                          type="button"
                          onClick={() => {
                            const n = Math.max(1, parseInt(customMuteVal, 10) || 30);
                            const mins = customMuteUnit === 'h' ? n * 60 : n;
                            setCustomMuteId(null);
                            updateChannel(ch.id, { mute_minutes: mins });
                          }}
                          className="h-8 px-3 rounded-lg bg-[#EDEDED] text-black text-xs font-medium cursor-pointer ml-auto"
                        >
                          Mute
                        </button>
                        <button
                          type="button"
                          onClick={() => setCustomMuteId(null)}
                          className="h-8 px-2 rounded-lg text-xs text-[#71717A] hover:text-[#EDEDED] cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* RULES */}
      {tab === 'rules' && (
        <div className="space-y-4 max-w-3xl">
          <div className="pb-1">
            <h2 className="text-base font-medium text-[#EDEDED]">Routing rules</h2>
            <p className="text-xs text-[#71717A] mt-1 leading-relaxed">
              Per-alert exceptions that override your Notifications and Channel defaults. Added here or automatically when you toggle Push, SMS, or Signal on an alert card.
            </p>
          </div>

          <form onSubmit={createRule} className="bg-[#111114] border border-white/[0.08] rounded-xl p-5 space-y-3">
            <h3 className="text-sm font-medium text-[#EDEDED]">Add rule</h3>
            <div className="grid sm:grid-cols-2 gap-3">
              <div className="min-w-0">
                <label className="block text-xs text-[#71717A] mb-1">Match text</label>
                <input
                  type="text"
                  required
                  value={ruleMatch}
                  onChange={(e) => setRuleMatch(e.target.value)}
                  placeholder="e.g. Netdata, Jellyfin"
                  maxLength={120}
                  className="w-full h-9 bg-black border border-white/[0.08] rounded-lg px-3 text-[13px] text-[#EDEDED] placeholder-[#71717A] focus:outline-none focus:border-[#FF6B00]"
                />
              </div>
              <div className="min-w-0">
                <label className="block text-xs text-[#71717A] mb-1">Channel</label>
                <select
                  value={ruleChId}
                  onChange={(e) => setRuleChId(e.target.value)}
                  className="w-full h-9 bg-black border border-white/[0.08] rounded-lg px-3 text-[13px] text-[#EDEDED] focus:outline-none focus:border-[#FF6B00]"
                >
                  <option value="">All channels</option>
                  {channels.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
              </div>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="min-w-0">
                <label className="block text-xs text-[#71717A] mb-1">Severity</label>
                <select
                  value={ruleSev}
                  onChange={(e) => setRuleSev(e.target.value as typeof ruleSev)}
                  className="w-full h-9 bg-black border border-white/[0.08] rounded-lg px-2.5 text-[13px] text-[#EDEDED] focus:outline-none focus:border-[#FF6B00]"
                >
                  <option value="">Keep original</option>
                  <option value="info">Info</option>
                  <option value="warn">Warn</option>
                  <option value="critical">Critical</option>
                </select>
              </div>
              <div className="min-w-0">
                <label className="block text-xs text-[#71717A] mb-1">Push</label>
                <select
                  value={rulePush}
                  onChange={(e) => setRulePush(e.target.value as typeof rulePush)}
                  className="w-full h-9 bg-black border border-white/[0.08] rounded-lg px-2.5 text-[13px] text-[#EDEDED] focus:outline-none focus:border-[#FF6B00]"
                >
                  <option value="default">Channel default</option>
                  <option value="force">Always</option>
                  <option value="suppress">Off</option>
                </select>
              </div>
              <div className="min-w-0">
                <label className="block text-xs text-[#71717A] mb-1">SMS</label>
                <select
                  value={ruleSms}
                  onChange={(e) => setRuleSms(e.target.value as typeof ruleSms)}
                  className="w-full h-9 bg-black border border-white/[0.08] rounded-lg px-2.5 text-[13px] text-[#EDEDED] focus:outline-none focus:border-[#FF6B00]"
                >
                  <option value="default">Channel default</option>
                  <option value="force">Always</option>
                  <option value="suppress">Off</option>
                </select>
              </div>
              <div className="min-w-0">
                <label className="block text-xs text-[#71717A] mb-1">Signal</label>
                <select
                  value={ruleSig}
                  onChange={(e) => setRuleSig(e.target.value as typeof ruleSig)}
                  className="w-full h-9 bg-black border border-white/[0.08] rounded-lg px-2.5 text-[13px] text-[#EDEDED] focus:outline-none focus:border-[#FF6B00]"
                >
                  <option value="default">Channel default</option>
                  <option value="force">Always</option>
                  <option value="suppress">Off</option>
                </select>
              </div>
            </div>
            <div className="flex justify-end pt-1">
              <button
                type="submit"
                className="h-8 inline-flex items-center gap-1.5 bg-[#FF6B00] hover:bg-[#e55f00] text-black text-xs font-medium px-4 rounded-lg cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" strokeWidth={1.5} />
                Add rule
              </button>
            </div>
          </form>

          <div className="bg-[#111114] border border-white/[0.08] rounded-xl p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-medium text-[#EDEDED]">Active rules</h3>
              <span className="font-mono text-xs text-[#71717A] tabular-nums">{rules.length}</span>
            </div>
            {rules.length === 0 ? (
              <p className="text-xs text-[#71717A]">No routing rules yet.</p>
            ) : (
              <div className="divide-y divide-white/[0.06]">
                {rules.map((r) => {
                  const isEditing = editRuleId === r.id;
                  const actLabel = (v?: string) => (v === 'force' ? 'Always' : v === 'suppress' ? 'Off' : '');
                  const sevLabel = (v?: string) => (v === 'info' ? 'Info' : v === 'warn' ? 'Warn' : v === 'critical' ? 'Critical' : '');
                  const parts: string[] = [];
                  if (r.override_severity) parts.push(`Severity: ${sevLabel(r.override_severity)}`);
                  if (r.push_action && r.push_action !== 'default') parts.push(`Push: ${actLabel(r.push_action)}`);
                  if (r.sms_action !== 'default') parts.push(`SMS: ${actLabel(r.sms_action)}`);
                  if (r.signal_action !== 'default') parts.push(`Signal: ${actLabel(r.signal_action)}`);

                  if (!isEditing) {
                    return (
                      <div key={r.id} className="flex items-start justify-between gap-3 py-3 first:pt-0 last:pb-0">
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2 text-[13px]">
                            <span className="font-medium text-[#EDEDED] truncate">{r.match_text}</span>
                            <span className="font-mono text-xs text-[#71717A]">
                              {r.channel_name ? `#${r.channel_name}` : 'All channels'}
                            </span>
                          </div>
                          <p className="text-xs leading-relaxed">
                            {parts.length > 0 ? (
                              <>
                                <span className="text-[#EDEDED]">{parts.join(' · ')}</span>
                                <span className="text-[#71717A]"> · others follow defaults</span>
                              </>
                            ) : (
                              <span className="text-[#71717A]">No overrides active</span>
                            )}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => startEditRule(r)}
                            className="h-7 px-2.5 rounded-md border border-white/[0.08] bg-black text-xs font-medium text-[#EDEDED] hover:bg-white/[0.06] cursor-pointer"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => deleteRule(r.id)}
                            aria-label="Delete rule"
                            className="text-[#71717A] hover:text-[#E5484D] p-1 cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" strokeWidth={1.5} />
                          </button>
                        </div>
                      </div>
                    );
                  }

                  return (
                    <div key={r.id} className="py-3 first:pt-0 last:pb-0 space-y-3">
                      <div className="grid sm:grid-cols-2 gap-3">
                        <div className="min-w-0">
                          <label className="block text-xs text-[#71717A] mb-1">Match text</label>
                          <input
                            type="text"
                            value={editRuleMatch}
                            onChange={(e) => setEditRuleMatch(e.target.value)}
                            maxLength={120}
                            className="w-full h-9 bg-black border border-white/[0.08] rounded-lg px-3 text-[13px] text-[#EDEDED] focus:outline-none focus:border-[#FF6B00]"
                          />
                        </div>
                        <div className="min-w-0">
                          <label className="block text-xs text-[#71717A] mb-1">Channel</label>
                          <select
                            value={editRuleChId}
                            onChange={(e) => setEditRuleChId(e.target.value)}
                            className="w-full h-9 bg-black border border-white/[0.08] rounded-lg px-3 text-[13px] text-[#EDEDED] focus:outline-none focus:border-[#FF6B00]"
                          >
                            <option value="">All channels</option>
                            {channels.map((c) => (
                              <option key={c.id} value={c.id}>{c.name}</option>
                            ))}
                          </select>
                        </div>
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                        <div className="min-w-0">
                          <label className="block text-xs text-[#71717A] mb-1">Severity</label>
                          <select
                            value={editRuleSev}
                            onChange={(e) => setEditRuleSev(e.target.value as typeof editRuleSev)}
                            className="w-full h-9 bg-black border border-white/[0.08] rounded-lg px-2.5 text-[13px] text-[#EDEDED] focus:outline-none focus:border-[#FF6B00]"
                          >
                            <option value="">Keep original</option>
                            <option value="info">Info</option>
                            <option value="warn">Warn</option>
                            <option value="critical">Critical</option>
                          </select>
                        </div>
                        <div className="min-w-0">
                          <label className="block text-xs text-[#71717A] mb-1">Push</label>
                          <select
                            value={editRulePush}
                            onChange={(e) => setEditRulePush(e.target.value as typeof editRulePush)}
                            className="w-full h-9 bg-black border border-white/[0.08] rounded-lg px-2.5 text-[13px] text-[#EDEDED] focus:outline-none focus:border-[#FF6B00]"
                          >
                            <option value="default">Channel default</option>
                            <option value="force">Always</option>
                            <option value="suppress">Off</option>
                          </select>
                        </div>
                        <div className="min-w-0">
                          <label className="block text-xs text-[#71717A] mb-1">SMS</label>
                          <select
                            value={editRuleSms}
                            onChange={(e) => setEditRuleSms(e.target.value as typeof editRuleSms)}
                            className="w-full h-9 bg-black border border-white/[0.08] rounded-lg px-2.5 text-[13px] text-[#EDEDED] focus:outline-none focus:border-[#FF6B00]"
                          >
                            <option value="default">Channel default</option>
                            <option value="force">Always</option>
                            <option value="suppress">Off</option>
                          </select>
                        </div>
                        <div className="min-w-0">
                          <label className="block text-xs text-[#71717A] mb-1">Signal</label>
                          <select
                            value={editRuleSig}
                            onChange={(e) => setEditRuleSig(e.target.value as typeof editRuleSig)}
                            className="w-full h-9 bg-black border border-white/[0.08] rounded-lg px-2.5 text-[13px] text-[#EDEDED] focus:outline-none focus:border-[#FF6B00]"
                          >
                            <option value="default">Channel default</option>
                            <option value="force">Always</option>
                            <option value="suppress">Off</option>
                          </select>
                        </div>
                      </div>
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setEditRuleId(null)}
                          className="h-8 px-3 rounded-lg text-xs text-[#71717A] hover:text-[#EDEDED] cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={() => saveEditRule(r.id)}
                          className="h-8 px-3.5 rounded-lg bg-[#FF6B00] hover:bg-[#e55f00] text-black text-xs font-medium cursor-pointer"
                        >
                          Save
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* IGNORED */}
      {tab === 'ignored' && (
        <div className="max-w-3xl">
      {/* Ignored Alerts */}
      <section className="bg-[#111114] border border-white/[0.08] rounded-xl p-5 space-y-3">
        <div>
          <h2 className="text-sm font-medium text-[#EDEDED]">Ignored alerts</h2>
          <p className="text-[13px] text-[#71717A] mt-0.5">
            Matching webhooks are dropped before saving or sending notifications
          </p>
        </div>
        {ignoredRules.length === 0 ? (
          <p className="text-[13px] text-[#71717A]">No ignored alerts</p>
        ) : (
          <div className="divide-y divide-white/[0.06]">
            {ignoredRules.map((rule) => (
              <div key={rule.id} className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 font-mono text-xs text-[#71717A]">
                    <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: rule.channel_color }} />
                    <span>{rule.channel_name}</span>
                  </div>
                  <div className="text-[13px] text-[#EDEDED] truncate mt-0.5">{rule.title}</div>
                </div>
                <button
                  onClick={() => removeIgnored(rule.id)}
                  className="shrink-0 h-7 text-xs px-2.5 rounded-md bg-[#18181C] text-[#A1A1A6] hover:text-[#EDEDED] hover:bg-white/[0.1] transition-colors duration-150 cursor-pointer"
                >
                  Un-ignore
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
        </div>
      )}
    </div>
  );
};
