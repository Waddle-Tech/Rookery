import React, { useState } from 'react';
import type { AlertItem, Channel, User } from '../types';
import { relativeTime } from '../api';
import {
  Bell,
  BellOff,
  CheckCheck,
  ExternalLink,
  Eye,
  Folder,
  MessageSquare,
  MessageSquareOff,
  Search,
  Send,
  Trash2,
  Wrench,
} from 'lucide-react';

interface Props {
  user: User;
  channels: Channel[];
  alerts: AlertItem[];
  delivery?: { push: boolean; sms: boolean; signal: boolean };
  selectedChannel: string;
  onSelectChannel: (slug: string) => void;
  severityFilter: string;
  onSeverityChange: (sev: string) => void;
  statusFilter: string;
  onStatusChange: (st: string) => void;
  search: string;
  onSearchChange: (q: string) => void;
  onAck: (id: number) => void;
  onResolve: (id: number) => void;
  onIgnore: (id: number) => void;
  onSuppressSms: (alert: AlertItem) => void;
  onSuppressSignal: (alert: AlertItem) => void;
  onToggleTransport: (alert: AlertItem, transport: 'push' | 'sms' | 'signal', enabled: boolean) => void;
  onDelete: (id: number) => void;
  onSendTest: () => void;
  liveConnected: boolean;
}

const SEV_STYLE = {
  critical: {
    bar: 'bg-[#E5484D]',
    text: 'text-[#E5484D]',
    label: 'Critical',
  },
  warn: {
    bar: 'bg-[#FF6B00]',
    text: 'text-[#FF6B00]',
    label: 'Warn',
  },
  info: {
    bar: 'bg-zinc-600',
    text: 'text-[#A1A1A6]',
    label: 'Info',
  },
} as const;

export const FeedView: React.FC<Props> = ({
  user,
  channels,
  alerts,
  delivery = { push: true, sms: false, signal: false },
  selectedChannel,
  onSelectChannel,
  severityFilter,
  onSeverityChange,
  statusFilter,
  onStatusChange,
  search,
  onSearchChange,
  onAck,
  onResolve,
  onIgnore,
  onSuppressSms,
  onSuppressSignal: _onSuppressSignal,
  onToggleTransport,
  onDelete,
  onSendTest,
  liveConnected,
}) => {
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [chipState, setChipState] = useState<Record<string, boolean>>({});
  const totalFiring = channels.reduce((sum, c) => sum + (c.firing_count || 0), 0);
  const activeChannelObj = channels.find((c) => c.slug === selectedChannel);
  const activeFolder = selectedChannel.startsWith('folder:') ? selectedChannel.slice('folder:'.length) : null;
  const pageTitle = activeFolder ? activeFolder : activeChannelObj ? `#${activeChannelObj.name}` : 'All alerts';
  const folderNames = Array.from(
    new Set(channels.map((c) => (c.folder || '').trim()).filter(Boolean))
  ).sort((a, b) => a.localeCompare(b));

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-3">
            <h1 className="text-xl font-medium tracking-tight text-[#EDEDED] truncate">
              {pageTitle}
            </h1>
            <span className="inline-flex items-center gap-1.5 font-mono text-xs text-[#71717A] tabular-nums">
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  liveConnected ? 'bg-[#4CC38A]' : 'bg-zinc-600'
                }`}
              />
              {liveConnected ? 'Live' : 'Connecting'}
            </span>
          </div>
          <p className="text-[13px] text-[#71717A] mt-0.5 tabular-nums">
            {totalFiring > 0
              ? `${totalFiring} firing across ${channels.length} channels`
              : `No active alerts across ${channels.length} channels`}
          </p>
        </div>

        {user.role === 'admin' && (
          <button
            onClick={onSendTest}
            className="shrink-0 h-9 inline-flex items-center gap-2 text-[13px] font-medium px-3 rounded-lg bg-[#EDEDED] text-black hover:bg-white transition-colors duration-150 active:scale-[0.98] cursor-pointer"
          >
            <Send className="w-4 h-4" strokeWidth={1.5} />
            Test alert
          </button>
        )}
      </div>

      {/* Mobile-only channel selector strip (desktop uses sidebar) */}
      <div className="md:hidden flex gap-2 overflow-x-auto pb-1 no-scrollbar">
        <button
          onClick={() => onSelectChannel('all')}
          className={`shrink-0 h-8 px-3 rounded-lg text-xs font-medium border transition-colors duration-150 cursor-pointer flex items-center gap-1.5 tabular-nums ${
            selectedChannel === 'all'
              ? 'bg-[#18181C] text-[#EDEDED] border-[#FF6B00]/60'
              : 'bg-[#111114] text-[#A1A1A6] border-white/[0.08]'
          }`}
        >
          All
          {totalFiring > 0 && <span className="font-mono text-[#FF6B00]">{totalFiring}</span>}
        </button>
        {folderNames.map((fname) => {
          const fkey = `folder:${fname}`;
          const active = selectedChannel === fkey;
          const fCount = channels
            .filter((c) => (c.folder || '').trim() === fname)
            .reduce((sum, c) => sum + (c.firing_count || 0), 0);
          return (
            <button
              key={fkey}
              onClick={() => onSelectChannel(fkey)}
              className={`shrink-0 h-8 px-3 rounded-lg text-xs font-medium border transition-colors duration-150 cursor-pointer flex items-center gap-1.5 tabular-nums ${
                active
                  ? 'bg-[#18181C] text-[#EDEDED] border-[#FF6B00]/60'
                  : 'bg-[#111114] text-[#A1A1A6] border-white/[0.08]'
              }`}
            >
              <Folder className="w-3.5 h-3.5 text-[#71717A]" strokeWidth={1.5} />
              {fname}
              {fCount > 0 && <span className="font-mono text-[#E5484D]">{fCount}</span>}
            </button>
          );
        })}
        {channels.map((ch) => {
          const active = selectedChannel === ch.slug;
          return (
            <button
              key={ch.id}
              onClick={() => onSelectChannel(ch.slug)}
              className={`shrink-0 h-8 px-3 rounded-lg text-xs font-medium border transition-colors duration-150 cursor-pointer flex items-center gap-1.5 tabular-nums ${
                active
                  ? 'bg-[#18181C] text-[#EDEDED] border-[#FF6B00]/60'
                  : 'bg-[#111114] text-[#A1A1A6] border-white/[0.08]'
              }`}
            >
              <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: ch.color }} />
              {ch.name}
              {(ch.firing_count || 0) > 0 && (
                <span className="font-mono text-[#E5484D]">{ch.firing_count}</span>
              )}
            </button>
          );
        })}
      </div>

      {/* Search & Filters */}
      <div className="flex flex-wrap gap-2">
        <div className="relative flex-1 min-w-[180px]">
          <Search className="w-4 h-4 text-[#71717A] absolute left-3 top-1/2 -translate-y-1/2" strokeWidth={1.5} />
          <input
            type="text"
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search"
            className="w-full h-9 bg-[#111114] border border-white/[0.08] rounded-lg pl-9 pr-3 text-[13px] text-[#EDEDED] placeholder-[#71717A] focus:outline-none focus:border-[#FF6B00] transition-colors duration-150"
          />
        </div>
        <select
          value={severityFilter}
          onChange={(e) => onSeverityChange(e.target.value)}
          aria-label="Filter by severity"
          className="h-9 bg-[#111114] border border-white/[0.08] rounded-lg px-3 text-[13px] text-[#A1A1A6] focus:outline-none focus:border-[#FF6B00] transition-colors duration-150"
        >
          <option value="">All severities</option>
          <option value="critical">Critical</option>
          <option value="warn">Warn</option>
          <option value="info">Info</option>
        </select>
        <select
          value={statusFilter}
          onChange={(e) => onStatusChange(e.target.value)}
          aria-label="Filter by status"
          className="h-9 bg-[#111114] border border-white/[0.08] rounded-lg px-3 text-[13px] text-[#A1A1A6] focus:outline-none focus:border-[#FF6B00] transition-colors duration-150"
        >
          <option value="active">Active</option>
          <option value="firing">Firing</option>
          <option value="acked">Seen</option>
          <option value="resolved">Resolved</option>
          <option value="">All statuses</option>
        </select>
      </div>

      {/* Alert Feed */}
      {alerts.length === 0 ? (
        <div className="bg-[#111114] border border-white/[0.08] rounded-xl p-12 text-center">
          <Bell className="w-6 h-6 text-[#71717A] mx-auto mb-3" strokeWidth={1.5} />
          <p className="text-sm font-medium text-[#EDEDED]">No alerts match these filters</p>
          <p className="text-[13px] text-[#71717A] mt-1">
            Events from connected webhooks appear here in real time
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          {alerts.map((alert) => {
            const st = SEV_STYLE[alert.severity] || SEV_STYLE.info;
            const isResolved = alert.status === 'resolved';
            const isExpanded = expandedId === alert.id;

            return (
              <article
                key={alert.id}
                className={`relative bg-[#111114] border border-white/[0.08] rounded-xl transition-colors duration-150 ${
                  isResolved ? 'opacity-65' : 'hover:border-white/[0.14]'
                }`}
              >
                <div className={`absolute left-0 top-0 bottom-0 w-0.5 rounded-l-xl ${isResolved ? 'bg-[#4CC38A]' : st.bar}`} />
                {alert.would_notify && alert.would_notify.startsWith('maintenance:') && (() => {
                  const targets = alert.would_notify
                    .slice('maintenance:'.length)
                    .split(',')
                    .map((s) => s.trim())
                    .filter((s) => s && s !== 'none');
                  const pushKey = `${alert.id}:push`;
                  const smsKey = `${alert.id}:sms`;
                  const sigKey = `${alert.id}:signal`;
                  const pushOn = pushKey in chipState ? chipState[pushKey] : targets.includes('Push');
                  const smsOn = smsKey in chipState ? chipState[smsKey] : targets.includes('SMS');
                  const sigOn = sigKey in chipState ? chipState[sigKey] : targets.includes('Signal');
                  const hasSms = delivery.sms || targets.includes('SMS');
                  const hasSig = delivery.signal || targets.includes('Signal');
                  const chipCls = (on: boolean) =>
                    on
                      ? 'bg-[#FF6B00]/15 text-[#FF6B00] hover:bg-[#FF6B00]/25'
                      : 'bg-white/[0.04] text-[#71717A] hover:text-[#A1A1A6] line-through';
                  const toggleChip = (kind: 'push' | 'sms' | 'signal', cur: boolean) => {
                    const next = !cur;
                    setChipState((prev) => ({ ...prev, [`${alert.id}:${kind}`]: next }));
                    onToggleTransport(alert, kind, next);
                  };
                  return (
                    <div className="h-7 px-4 pl-5 flex items-center justify-between gap-2 bg-[#141418] border-b border-white/[0.06] rounded-t-xl text-xs">
                      <span className="inline-flex items-center gap-1.5 text-[#A1A1A6] font-medium truncate">
                        <Wrench className="w-3 h-3 text-[#FF6B00] shrink-0" strokeWidth={1.6} />
                        <span className="truncate">Configuration mode</span>
                      </span>
                      <span className="flex items-center gap-1.5 shrink-0 font-mono">
                        <button
                          type="button"
                          onClick={() => toggleChip('push', pushOn)}
                          data-tip={pushOn ? 'Mute Push for this alert' : 'Enable Push for this alert'}
                          data-tip-align="right"
                          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded transition-colors duration-150 cursor-pointer ${chipCls(pushOn)}`}
                        >
                          <Bell className="w-3 h-3 shrink-0" strokeWidth={1.6} />
                          Push
                        </button>
                        {hasSms && (
                          <button
                            type="button"
                            onClick={() => toggleChip('sms', smsOn)}
                            data-tip={smsOn ? 'Mute SMS for this alert' : 'Enable SMS for this alert'}
                            data-tip-align="right"
                            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded transition-colors duration-150 cursor-pointer ${chipCls(smsOn)}`}
                          >
                            <MessageSquare className="w-3 h-3 shrink-0" strokeWidth={1.6} />
                            SMS
                          </button>
                        )}
                        {hasSig && (
                          <button
                            type="button"
                            onClick={() => toggleChip('signal', sigOn)}
                            data-tip={sigOn ? 'Mute Signal for this alert' : 'Enable Signal for this alert'}
                            data-tip-align="right"
                            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded transition-colors duration-150 cursor-pointer ${chipCls(sigOn)}`}
                          >
                            <Send className="w-3 h-3 shrink-0" strokeWidth={1.6} />
                            Signal
                          </button>
                        )}
                      </span>
                    </div>
                  );
                })()}
                <div className="p-4 pl-5">
                  <div className="flex items-start justify-between gap-4">
                    <button
                      onClick={() => setExpandedId(isExpanded ? null : alert.id)}
                      className="text-left flex-1 min-w-0 cursor-pointer"
                    >
                      <div className="flex flex-wrap items-center gap-2 mb-1 font-mono text-xs">
                        <span className={`font-medium ${isResolved ? 'text-[#4CC38A]' : st.text}`}>
                          {isResolved ? 'Resolved' : st.label}
                        </span>
                        <span className="text-[#71717A]">/</span>
                        <span className="text-[#A1A1A6] inline-flex items-center gap-1.5">
                          <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: alert.channel_color }} />
                          {alert.channel_name}
                        </span>
                        <span className="text-[#71717A]">· {alert.source_name}</span>
                        {alert.occurrence_count > 1 && (
                          <span className="text-[#A1A1A6] tabular-nums">×{alert.occurrence_count}</span>
                        )}
                      </div>
                      <h3 className="text-sm font-medium text-[#EDEDED] leading-snug">
                        {alert.title}
                      </h3>
                      {alert.message && (
                        <p
                          className={`text-[13px] text-[#A1A1A6] mt-1 whitespace-pre-wrap break-words leading-relaxed ${
                            isExpanded ? '' : 'line-clamp-2'
                          }`}
                        >
                          {alert.message}
                        </p>
                      )}
                    </button>
                    <span className="shrink-0 font-mono text-xs text-[#71717A] tabular-nums">
                      {relativeTime(alert.created_at)}
                    </span>
                  </div>

                  {/* Meta & Actions */}
                  <div className="flex flex-wrap items-center justify-between gap-2 mt-3 pt-3 border-t border-white/[0.06]">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {alert.tags.map((tag) => (
                        <span
                          key={tag}
                          className="font-mono text-xs px-1.5 py-0.5 rounded-md bg-[#18181C] text-[#A1A1A6]"
                        >
                          {tag}
                        </span>
                      ))}
                      {alert.status === 'acked' && alert.acked_by && (
                        <span className="font-mono text-xs text-[#71717A]">
                          Seen by {alert.acked_by}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      {alert.url && (
                        <a
                          href={alert.url}
                          target="_blank"
                          rel="noreferrer"
                          className="h-7 inline-flex items-center gap-1 text-xs px-2.5 rounded-md bg-[#18181C] text-[#A1A1A6] hover:text-[#EDEDED] transition-colors duration-150"
                        >
                          <ExternalLink className="w-3.5 h-3.5" strokeWidth={1.5} />
                          Open
                        </a>
                      )}
                      {alert.status === 'firing' && (
                        <button
                          onClick={() => onAck(alert.id)}
                          data-tip="Mark as seen"
                          data-tip-align="right"
                          aria-label="Mark as seen"
                          className="h-7 w-7 inline-flex items-center justify-center rounded-md bg-[#FF6B00]/15 text-[#FF6B00] hover:bg-[#FF6B00]/25 transition-colors duration-150 cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" strokeWidth={1.5} />
                        </button>
                      )}
                      {alert.status !== 'resolved' && (
                        <button
                          onClick={() => onResolve(alert.id)}
                          className="h-7 inline-flex items-center gap-1 text-xs px-2.5 rounded-md bg-[#4CC38A]/12 text-[#4CC38A] hover:bg-[#4CC38A]/20 transition-colors duration-150 cursor-pointer"
                        >
                          <CheckCheck className="w-3.5 h-3.5" strokeWidth={1.5} />
                          Resolve
                        </button>
                      )}
                      {alert.status !== 'resolved' && (
                        <button
                          onClick={() => onSuppressSms(alert)}
                          data-tip="Never text for this alert"
                          data-tip-align="right"
                          aria-label="Never text for this alert"
                          className="h-7 w-7 inline-flex items-center justify-center rounded-md bg-[#18181C] text-[#A1A1A6] hover:text-[#EDEDED] hover:bg-white/[0.1] transition-colors duration-150 cursor-pointer"
                        >
                          <MessageSquareOff className="w-3.5 h-3.5" strokeWidth={1.5} />
                        </button>
                      )}
                      {alert.status !== 'resolved' && (
                        <button
                          onClick={() => onIgnore(alert.id)}
                          data-tip="Ignore and mute future matches"
                          data-tip-align="right"
                          className="h-7 inline-flex items-center gap-1 text-xs px-2.5 rounded-md bg-[#18181C] text-[#A1A1A6] hover:text-[#EDEDED] hover:bg-white/[0.1] transition-colors duration-150 cursor-pointer"
                        >
                          <BellOff className="w-3.5 h-3.5" strokeWidth={1.5} />
                          Ignore
                        </button>
                      )}
                      {user.role === 'admin' && (
                        <button
                          onClick={() => onDelete(alert.id)}
                          data-tip="Delete alert"
                          data-tip-align="right"
                          aria-label="Delete alert"
                          className="h-7 w-7 inline-flex items-center justify-center rounded-md text-[#71717A] hover:text-[#E5484D] hover:bg-[#E5484D]/10 transition-colors duration-150 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};
