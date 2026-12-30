import React, { useEffect, useState } from 'react';
import { api, urlBase64ToUint8Array } from '../api';
import { prepareCreationOptions, serializeCreationCredential } from '../webauthn';
import type { Channel, IgnoredRule, PasskeyItem, PushSubscriptionItem, Severity, User } from '../types';
import { KeyRound, Smartphone, Trash2 } from 'lucide-react';

interface Props {
  user: User;
  channels: Channel[];
  onUserUpdated: (user: User) => void;
  onRefreshChannels: () => void;
  notify: (msg: string, isError?: boolean) => void;
}

export const PreferencesView: React.FC<Props> = ({
  user,
  channels,
  onUserUpdated,
  onRefreshChannels,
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

  const [subs, setSubs] = useState<PushSubscriptionItem[]>([]);
  const [ignoredRules, setIgnoredRules] = useState<IgnoredRule[]>([]);
  const [passkeys, setPasskeys] = useState<PasskeyItem[]>([]);
  const [pkLabel, setPkLabel] = useState(defaultDeviceLabel);
  const [pkBusy, setPkBusy] = useState(false);
  const [deviceLabel, setDeviceLabel] = useState(defaultDeviceLabel);
  const [signalNumber, setSignalNumber] = useState(user.signal_number || '');
  const [quietEnabled, setQuietEnabled] = useState(user.quiet_enabled);
  const [quietStart, setQuietStart] = useState(user.quiet_start || '22:00');
  const [quietEnd, setQuietEnd] = useState(user.quiet_end || '07:00');
  const [allowCrit, setAllowCrit] = useState(user.quiet_allow_critical);
  const [pushBusy, setPushBusy] = useState(false);
  const [customMuteId, setCustomMuteId] = useState<number | null>(null);
  const [customMuteVal, setCustomMuteVal] = useState('30');
  const [customMuteUnit, setCustomMuteUnit] = useState<'m' | 'h'>('m');

  const [curPw, setCurPw] = useState('');
  const [newPw, setNewPw] = useState('');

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

  const loadPasskeys = async () => {
    try {
      const res = await api<{ passkeys: PasskeyItem[] }>('/api/v1/auth/passkeys');
      setPasskeys(res.passkeys);
    } catch {
      // ignore
    }
  };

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

  const removeIgnored = async (id: number) => {
    try {
      await api(`/api/v1/ignored/${id}`, { method: 'DELETE' });
      await loadIgnored();
      notify('Rule removed');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to remove rule', true);
    }
  };

  useEffect(() => {
    loadSubs();
    loadIgnored();
    loadPasskeys();
  }, []);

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

  const changePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api('/api/v1/auth/password', {
        method: 'POST',
        body: JSON.stringify({ current_password: curPw, new_password: newPw }),
      });
      setCurPw('');
      setNewPw('');
      notify('Password updated');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Password change failed', true);
    }
  };

  return (
    <div className="space-y-6 max-w-3xl">
      <div>
        <h1 className="text-xl font-medium tracking-tight text-[#EDEDED]">Preferences</h1>
        <p className="text-[13px] text-[#71717A] mt-0.5">
          Push devices, quiet hours, and per-channel delivery
        </p>
      </div>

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

      {/* Quiet Hours & Signal */}
      <section className="bg-[#111114] border border-white/[0.08] rounded-xl p-5 space-y-4">
        <h2 className="text-sm font-medium text-[#EDEDED]">Quiet hours and Signal backup</h2>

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

        <div>
          <label className="block text-xs text-[#71717A] mb-1">
            Signal phone number (optional backup)
          </label>
          <input
            type="tel"
            value={signalNumber}
            onChange={(e) => setSignalNumber(e.target.value)}
            placeholder="+15551234567"
            className="w-full sm:w-72 h-9 bg-black border border-white/[0.08] rounded-lg px-3 text-[13px] font-mono text-[#EDEDED] placeholder-[#71717A] focus:outline-none focus:border-[#FF6B00]"
          />
        </div>

        <button
          onClick={savePrefs}
          className="h-9 bg-[#EDEDED] hover:bg-white text-black font-medium text-[13px] px-4 rounded-lg transition-colors duration-150 cursor-pointer"
        >
          Save preferences
        </button>
      </section>

      {/* Channel Subscriptions */}
      <section className="space-y-3">
        <h2 className="text-sm font-medium text-[#EDEDED]">Channels</h2>
        <div className="space-y-2.5">
          {channels.map((ch) => {
            const muted = Boolean(ch.muted_until && new Date(ch.muted_until).getTime() > Date.now());
            const subbed = ch.subscribed ?? true;
            const curSev = ch.min_severity || 'info';
            const showCustom = !muted && customMuteId === ch.id;
            return (
              <div
                key={ch.id}
                className="relative overflow-hidden rounded-xl bg-[#111114] border border-white/[0.08]"
              >
                <div
                  className="absolute left-0 top-0 bottom-0 w-0.5"
                  style={{ backgroundColor: ch.color }}
                />

                {/* Header strip */}
                <div className="flex items-center justify-between gap-3 px-4 pl-5 py-2.5 bg-white/[0.025] border-b border-white/[0.06]">
                  <div className="min-w-0 flex items-center gap-2">
                    <span className="text-[13px] font-medium text-[#EDEDED] truncate">{ch.name}</span>
                    {muted && (
                      <span className="shrink-0 font-mono text-xs text-[#FF6B00] tabular-nums">
                        Muted until {new Date(ch.muted_until!).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </span>
                    )}
                  </div>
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

                {/* 2x2 controls grid */}
                <div className="p-3.5 pl-5">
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
                    <div className="flex items-center gap-2 pt-3 mt-3 border-t border-white/[0.06]">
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
      </section>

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
        <div className="grid sm:grid-cols-2 gap-3">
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
            placeholder="New password (8+ characters)"
            value={newPw}
            onChange={(e) => setNewPw(e.target.value)}
            className="h-9 bg-black border border-white/[0.08] rounded-lg px-3 text-[13px] text-[#EDEDED] placeholder-[#71717A] focus:outline-none focus:border-[#FF6B00]"
          />
        </div>
        <button
          type="submit"
          className="h-9 bg-[#18181C] hover:bg-white/[0.08] border border-white/[0.08] text-[#EDEDED] text-[13px] font-medium px-4 rounded-lg transition-colors duration-150 cursor-pointer"
        >
          Update password
        </button>
      </form>
    </div>
  );
};
