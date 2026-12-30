import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api';
import type { AboutInfo, AlertItem, BrandConfig, Channel, User } from './types';
import { LoginView } from './components/LoginView';
import { FeedView } from './components/FeedView';
import { PreferencesView } from './components/PreferencesView';
import { AdminView } from './components/AdminView';
import { Bell, ChevronDown, ChevronRight, Folder, LogOut, Settings2, Shield } from 'lucide-react';

type View = 'feed' | 'prefs' | 'admin';
type AdminTab = 'sources' | 'users' | 'signal' | 'branding' | 'security' | 'about';

const DEFAULT_BRAND: BrandConfig = {
  app_name: 'Rookery',
  app_tagline: 'Self-hosted alert hub and incident routing',
  accent_color: '#FF6B00',
  bg_color: '#000000',
  card_color: '#111114',
  has_logo: false,
  logo_url: null,
};

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [view, setView] = useState<View>('feed');
  const [adminTabRequest, setAdminTabRequest] = useState<{ tab: AdminTab; seq: number }>({
    tab: 'sources',
    seq: 0,
  });
  const [activeAdminTab, setActiveAdminTab] = useState<AdminTab>('sources');
  const [brand, setBrand] = useState<BrandConfig>(DEFAULT_BRAND);
  const [about, setAbout] = useState<AboutInfo | null>(null);
  const [collapsedFolders, setCollapsedFolders] = useState<Record<string, boolean>>(() => {
    try {
      const raw = window.localStorage.getItem('rookery_collapsed_folders');
      return raw ? (JSON.parse(raw) as Record<string, boolean>) : {};
    } catch {
      return {};
    }
  });

  const [channels, setChannels] = useState<Channel[]>([]);
  const [alerts, setAlerts] = useState<AlertItem[]>([]);
  const [selectedChannel, setSelectedChannel] = useState(() => {
    const p = new URLSearchParams(window.location.search).get('channel');
    return p || 'all';
  });

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (!selectedChannel || selectedChannel === 'all') {
      params.delete('channel');
    } else {
      params.set('channel', selectedChannel);
    }
    const qs = params.toString();
    const nextUrl = `${window.location.pathname}${qs ? `?${qs}` : ''}${window.location.hash}`;
    if (nextUrl !== `${window.location.pathname}${window.location.search}${window.location.hash}`) {
      window.history.replaceState(null, '', nextUrl);
    }
  }, [selectedChannel]);
  const [severityFilter, setSeverityFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('active');
  const [search, setSearch] = useState('');
  const [liveConnected, setLiveConnected] = useState(false);
  const [toast, setToast] = useState<{ msg: string; isError: boolean } | null>(null);

  const notify = useCallback((msg: string, isError = false) => {
    setToast({ msg, isError });
    window.setTimeout(() => setToast(null), 3200);
  }, []);

  const loadChannels = useCallback(async () => {
    const res = await api<{ channels: Channel[] }>('/api/v1/channels');
    setChannels(res.channels);
  }, []);

  const loadAlerts = useCallback(async () => {
    const params = new URLSearchParams();
    if (selectedChannel && selectedChannel !== 'all') {
      if (selectedChannel.startsWith('folder:')) {
        params.set('folder', selectedChannel.slice('folder:'.length));
      } else {
        params.set('channel', selectedChannel);
      }
    }
    if (severityFilter) params.set('severity', severityFilter);
    if (statusFilter) params.set('status', statusFilter);
    if (search.trim()) params.set('q', search.trim());
    params.set('limit', '100');
    const res = await api<{ alerts: AlertItem[] }>(`/api/v1/alerts?${params.toString()}`);
    setAlerts(res.alerts);
  }, [selectedChannel, severityFilter, statusFilter, search]);

  // Keep latest loaders in refs so typing/filtering never reconnects SSE
  const loadersRef = useRef({ loadAlerts, loadChannels });
  useEffect(() => {
    loadersRef.current = { loadAlerts, loadChannels };
  }, [loadAlerts, loadChannels]);

  const loadBrand = useCallback(async () => {
    try {
      const b = await api<BrandConfig>('/api/v1/brand');
      setBrand(b);
    } catch {
      // keep defaults
    }
  }, []);

  useEffect(() => {
    loadBrand();
  }, [loadBrand]);

  useEffect(() => {
    const root = document.documentElement.style;
    root.setProperty('--wt-accent', brand.accent_color || '#FF6B00');
    root.setProperty('--wt-bg', brand.bg_color || '#000000');
    root.setProperty('--wt-card', brand.card_color || '#111114');
    document.title = brand.app_name || 'Rookery';
    if (brand.logo_url) {
      const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
      if (link) link.href = brand.logo_url;
    }
  }, [brand]);

  useEffect(() => {
    api<{ user: User }>('/api/v1/auth/me')
      .then((res) => setUser(res.user))
      .catch(() => setUser(null))
      .finally(() => setAuthChecked(true));
  }, []);

  useEffect(() => {
    if (!user) return;
    loadChannels().catch(() => undefined);
    loadAlerts().catch(() => undefined);
  }, [user, loadChannels, loadAlerts]);

  const loadAbout = useCallback(() => {
    api<AboutInfo>('/api/v1/about')
      .then(setAbout)
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!user) return;
    loadAbout();
  }, [user?.id, loadAbout]);

  const toggleFolder = (folderName: string) => {
    setCollapsedFolders((prev) => {
      const next = { ...prev, [folderName]: !prev[folderName] };
      try {
        window.localStorage.setItem('rookery_collapsed_folders', JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  useEffect(() => {
    if (!user?.id) return;
    const es = new EventSource('/api/v1/stream', { withCredentials: true });
    es.onopen = () => setLiveConnected(true);
    es.onerror = () => setLiveConnected(false);
    const refresh = () => {
      loadersRef.current.loadAlerts().catch(() => undefined);
      loadersRef.current.loadChannels().catch(() => undefined);
    };
    es.addEventListener('alert', refresh);
    es.addEventListener('alert_update', refresh);
    return () => {
      es.close();
      setLiveConnected(false);
    };
  }, [user?.id]);

  const handleAck = async (id: number) => {
    await api(`/api/v1/alerts/${id}/ack`, { method: 'POST' });
    await Promise.all([loadAlerts(), loadChannels()]);
  };

  const handleResolve = async (id: number) => {
    await api(`/api/v1/alerts/${id}/resolve`, { method: 'POST' });
    await Promise.all([loadAlerts(), loadChannels()]);
  };

  const handleIgnore = async (id: number) => {
    await api(`/api/v1/alerts/${id}/ignore`, { method: 'POST' });
    await Promise.all([loadAlerts(), loadChannels()]);
    notify('Alert ignored — future matches muted');
  };

  const handleSuppressSms = async (alert: AlertItem) => {
    try {
      await api('/api/v1/rules', {
        method: 'POST',
        body: JSON.stringify({
          channel_id: alert.channel_id,
          match_text: alert.title,
          sms_action: 'suppress',
        }),
      });
      notify('SMS suppressed for matching alerts');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to add SMS rule', true);
    }
  };

  const handleSuppressSignal = async (alert: AlertItem) => {
    try {
      await api('/api/v1/rules', {
        method: 'POST',
        body: JSON.stringify({
          channel_id: alert.channel_id,
          match_text: alert.title,
          signal_action: 'suppress',
        }),
      });
      notify('Signal suppressed for matching alerts');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to add Signal rule', true);
    }
  };

  const handleToggleTransport = async (
    alert: AlertItem,
    transport: 'push' | 'sms' | 'signal',
    enabled: boolean
  ) => {
    try {
      await api('/api/v1/rules/toggle', {
        method: 'POST',
        body: JSON.stringify({
          channel_id: alert.channel_id,
          match_text: alert.title,
          transport,
          enabled,
        }),
      });
      const label = transport === 'sms' ? 'SMS' : transport === 'signal' ? 'Signal' : 'Push';
      notify(`${label} ${enabled ? 'enabled' : 'muted'} for matching alerts`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to update rule', true);
    }
  };

  const handleDelete = async (id: number) => {
    await api(`/api/v1/alerts/${id}`, { method: 'DELETE' });
    await Promise.all([loadAlerts(), loadChannels()]);
  };

  const handleTestAlert = async () => {
    try {
      await api('/api/v1/alerts/test', {
        method: 'POST',
        body: JSON.stringify({
          channel_slug: selectedChannel !== 'all' && !selectedChannel.startsWith('folder:') ? selectedChannel : 'general',
          severity: 'warn',
          title: 'Rookery test notification',
          message: 'Live feed, SSE stream, and Web Push routing check',
        }),
      });
      notify('Test alert sent');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Test failed', true);
    }
  };

  const handleLogout = async () => {
    await api('/api/v1/auth/logout', { method: 'POST' });
    setUser(null);
    setView('feed');
  };

  if (!authChecked) {
    return (
      <div className="min-h-dvh flex items-center justify-center text-xs text-[#71717A]" style={{ backgroundColor: 'var(--wt-bg)' }}>
        Loading {brand.app_name}
      </div>
    );
  }

  if (!user) {
    return <LoginView brand={brand} onLogin={setUser} />;
  }

  const totalFiring = channels.reduce((sum, c) => sum + (c.firing_count || 0), 0);
  const versionLabel = `v${about?.version || '1.1.9'}`;
  const openView = (next: View) => {
    if (next === 'admin') {
      setActiveAdminTab('sources');
      setAdminTabRequest((prev) => ({ tab: 'sources', seq: prev.seq + 1 }));
    }
    setView(next);
  };
  const openAbout = () => {
    if (user.role !== 'admin') return;
    setActiveAdminTab('about');
    setAdminTabRequest((prev) => ({ tab: 'about', seq: prev.seq + 1 }));
    setView('admin');
  };
  const ungroupedChannels = channels.filter((c) => !(c.folder || '').trim());
  const folderMap = new Map<string, Channel[]>();
  for (const ch of channels) {
    const f = (ch.folder || '').trim();
    if (!f) continue;
    const list = folderMap.get(f) || [];
    list.push(ch);
    folderMap.set(f, list);
  }
  const folderEntries = Array.from(folderMap.entries()).sort((a, b) => a[0].localeCompare(b[0]));

  const renderChannelRow = (ch: Channel, indented = false) => {
    const active = view === 'feed' && selectedChannel === ch.slug;
    return (
      <button
        key={ch.id}
        onClick={() => {
          setSelectedChannel(ch.slug);
          setView('feed');
        }}
        className={`w-full h-8 flex items-center justify-between ${indented ? 'pl-7 pr-3' : 'px-3'} rounded-lg text-[13px] transition-colors duration-150 cursor-pointer border-l-2 ${
          active
            ? 'border-[#FF6B00] bg-white/[0.04] text-[#EDEDED] font-medium'
            : 'border-transparent text-[#A1A1A6] hover:text-[#EDEDED] hover:bg-white/[0.03]'
        }`}
      >
        <span className="flex items-center gap-2 truncate">
          <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: ch.color }} />
          <span className="truncate">{ch.name}</span>
        </span>
        {(ch.firing_count || 0) > 0 && (
          <span className="font-mono text-xs text-[#E5484D] tabular-nums">{ch.firing_count}</span>
        )}
      </button>
    );
  };

  const navItems: { id: View; label: string; icon: React.ComponentType<{ className?: string; strokeWidth?: string | number }> }[] = [
    { id: 'feed', label: 'Alerts', icon: Bell },
    { id: 'prefs', label: 'Preferences', icon: Settings2 },
    ...(user.role === 'admin' ? [{ id: 'admin' as View, label: 'Admin', icon: Shield }] : []),
  ];

  return (
    <div className="min-h-dvh text-[#EDEDED] flex flex-col md:flex-row" style={{ backgroundColor: 'var(--wt-bg)' }}>
      {/* Desktop Sidebar — sticky viewport height so Version & Sign out stay always visible */}
      <aside className="hidden md:flex md:flex-col md:sticky md:top-0 md:h-dvh w-64 shrink-0 border-r border-white/[0.08] bg-[#0A0A0C] p-4">
        <div className="shrink-0 flex items-center gap-3 mb-6 px-1">
          <img
            src={brand.logo_url || '/icons/icon-96x96.png'}
            alt={brand.app_name}
            className="w-8 h-8 rounded-lg border border-white/[0.08] object-contain"
          />
          <div className="min-w-0">
            <div className="text-sm font-semibold tracking-tight leading-none text-[#EDEDED] truncate">
              {brand.app_name}
            </div>
            <div className="text-xs text-[#71717A] truncate mt-1">{user.display_name}</div>
          </div>
        </div>

        <nav className="shrink-0 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = view === item.id;
            return (
              <button
                key={item.id}
                onClick={() => openView(item.id)}
                className={`w-full h-9 flex items-center gap-2.5 px-3 rounded-lg text-[13px] font-medium transition-colors duration-150 cursor-pointer ${
                  active
                    ? 'bg-[#18181C] text-[#EDEDED] border border-white/[0.08]'
                    : 'text-[#A1A1A6] hover:text-[#EDEDED] hover:bg-white/[0.04] border border-transparent'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0 text-[#71717A]" strokeWidth={1.5} />
                {item.label}
              </button>
            );
          })}
        </nav>

        {/* Independently scrollable Channels & Folders list */}
        <div className="mt-5 flex-1 min-h-0 overflow-y-auto pr-1">
          <div className="px-3 mb-2 text-xs font-medium text-[#71717A]">Channels</div>
          <div className="space-y-0.5">
            <button
              onClick={() => {
                setSelectedChannel('all');
                setView('feed');
              }}
              className={`w-full h-8 flex items-center justify-between px-3 rounded-lg text-[13px] transition-colors duration-150 cursor-pointer border-l-2 ${
                view === 'feed' && selectedChannel === 'all'
                  ? 'border-[#FF6B00] bg-white/[0.04] text-[#EDEDED] font-medium'
                  : 'border-transparent text-[#A1A1A6] hover:text-[#EDEDED] hover:bg-white/[0.03]'
              }`}
            >
              <span>All alerts</span>
              {totalFiring > 0 && (
                <span className="font-mono text-xs text-[#FF6B00] tabular-nums">{totalFiring}</span>
              )}
            </button>

            {folderEntries.map(([folderName, list]) => {
              const collapsed = !!collapsedFolders[folderName];
              const folderKey = `folder:${folderName}`;
              const folderActive = view === 'feed' && selectedChannel === folderKey;
              const folderFiring = list.reduce((sum, c) => sum + (c.firing_count || 0), 0);
              return (
                <div key={folderName} className="pt-1">
                  <div
                    className={`w-full h-8 flex items-center rounded-lg border-l-2 transition-colors duration-150 ${
                      folderActive
                        ? 'border-[#FF6B00] bg-white/[0.04] text-[#EDEDED] font-medium'
                        : 'border-transparent text-[#A1A1A6] hover:text-[#EDEDED] hover:bg-white/[0.03]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => toggleFolder(folderName)}
                      aria-label={collapsed ? `Expand ${folderName}` : `Collapse ${folderName}`}
                      className="pl-2 pr-1 h-full flex items-center text-[#71717A] hover:text-[#EDEDED] cursor-pointer"
                    >
                      {collapsed ? (
                        <ChevronRight className="w-3.5 h-3.5" strokeWidth={1.5} />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5" strokeWidth={1.5} />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedChannel(folderKey);
                        setView('feed');
                      }}
                      className="flex-1 min-w-0 h-full pr-3 flex items-center justify-between gap-2 text-[13px] cursor-pointer"
                    >
                      <span className="flex items-center gap-1.5 truncate">
                        <Folder className="w-3.5 h-3.5 shrink-0 text-[#71717A]" strokeWidth={1.5} />
                        <span className="truncate">{folderName}</span>
                      </span>
                      {folderFiring > 0 && (
                        <span className="font-mono text-xs text-[#E5484D] tabular-nums">{folderFiring}</span>
                      )}
                    </button>
                  </div>
                  {!collapsed && <div className="space-y-0.5 mt-0.5">{list.map((ch) => renderChannelRow(ch, true))}</div>}
                </div>
              );
            })}

            {ungroupedChannels.map((ch) => renderChannelRow(ch, false))}
          </div>
        </div>

        {/* Always-visible Version & Sign out footer */}
        <div className="shrink-0 pt-3 mt-3 border-t border-white/[0.08] space-y-1">
          {user.role === 'admin' ? (
            <button
              type="button"
              onClick={openAbout}
              className={`w-full h-8 flex items-center justify-between px-3 rounded-lg text-xs transition-colors duration-150 cursor-pointer ${
                view === 'admin' && activeAdminTab === 'about'
                  ? 'bg-[#18181C] text-[#EDEDED]'
                  : 'text-[#A1A1A6] hover:text-[#EDEDED] hover:bg-white/[0.04]'
              }`}
              title="Open About page"
            >
              <span className="font-mono tabular-nums">{versionLabel}</span>
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  about?.update_available ? 'bg-[#FF6B00]' : 'bg-[#30A46C]'
                }`}
              />
            </button>
          ) : (
            <div className="w-full h-8 flex items-center justify-between px-3 text-xs text-[#71717A]">
              <span className="font-mono tabular-nums">{versionLabel}</span>
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  about?.update_available ? 'bg-[#FF6B00]' : 'bg-[#30A46C]'
                }`}
              />
            </div>
          )}
          <button
            onClick={handleLogout}
            className="w-full h-9 flex items-center gap-2.5 px-3 rounded-lg text-[13px] text-[#71717A] hover:text-[#E5484D] hover:bg-[#E5484D]/10 transition-colors duration-150 cursor-pointer"
          >
            <LogOut className="w-4 h-4" strokeWidth={1.5} />
            Sign out
          </button>
        </div>
      </aside>

      {/* Mobile Header */}
      <header className="md:hidden sticky top-0 z-20 h-14 flex items-center justify-between px-4 border-b border-white/[0.08]" style={{ backgroundColor: 'var(--wt-bg)' }}>
        <div className="flex items-center gap-2.5 min-w-0">
          <img
            src={brand.logo_url || '/icons/icon-96x96.png'}
            alt={brand.app_name}
            className="w-7 h-7 rounded-lg border border-white/[0.08] object-contain shrink-0"
          />
          <span className="text-sm font-semibold tracking-tight text-[#EDEDED] truncate">
            {brand.app_name}
          </span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {user.role === 'admin' ? (
            <button
              type="button"
              onClick={openAbout}
              className="inline-flex items-center gap-1.5 font-mono text-xs tabular-nums px-2 py-1 rounded-md border border-white/[0.1] bg-[#111114] text-[#D4D4D8] cursor-pointer"
              title="Open About page"
            >
              {versionLabel}
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  about?.update_available ? 'bg-[#FF6B00]' : 'bg-[#30A46C]'
                }`}
              />
            </button>
          ) : (
            <span className="inline-flex items-center gap-1.5 font-mono text-xs tabular-nums px-2 py-1 rounded-md border border-white/[0.1] bg-[#111114] text-[#71717A]">
              {versionLabel}
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  about?.update_available ? 'bg-[#FF6B00]' : 'bg-[#30A46C]'
                }`}
              />
            </span>
          )}
          <button
            onClick={handleLogout}
            title="Sign out"
            aria-label="Sign out"
            className="text-[#71717A] hover:text-[#E5484D] p-2 cursor-pointer"
          >
            <LogOut className="w-4 h-4" strokeWidth={1.5} />
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 p-4 md:p-6 lg:p-8 pb-24 md:pb-8 max-w-6xl w-full">
        {view === 'feed' && (
          <FeedView
            user={user}
            channels={channels}
            alerts={alerts}
            delivery={about?.delivery || { push: true, sms: false, signal: false }}
            selectedChannel={selectedChannel}
            onSelectChannel={setSelectedChannel}
            severityFilter={severityFilter}
            onSeverityChange={setSeverityFilter}
            statusFilter={statusFilter}
            onStatusChange={setStatusFilter}
            search={search}
            onSearchChange={setSearch}
            onAck={handleAck}
            onResolve={handleResolve}
            onIgnore={handleIgnore}
            onSuppressSms={handleSuppressSms}
            onSuppressSignal={handleSuppressSignal}
            onToggleTransport={handleToggleTransport}
            onDelete={handleDelete}
            onSendTest={handleTestAlert}
            liveConnected={liveConnected}
          />
        )}
        {view === 'prefs' && (
          <PreferencesView
            user={user}
            channels={channels}
            delivery={about?.delivery || { push: true, sms: false, signal: false }}
            onUserUpdated={setUser}
            onRefreshChannels={loadChannels}
            onRefreshDelivery={loadAbout}
            onOpenAdminDelivery={() => {
              setAdminTabRequest((r) => ({ tab: 'signal', seq: r.seq + 1 }));
              setView('admin');
            }}
            notify={notify}
          />
        )}
        {view === 'admin' && user.role === 'admin' && (
          <AdminView
            brand={brand}
            tabRequest={adminTabRequest}
            onTabChange={setActiveAdminTab}
            onBrandUpdated={loadBrand}
            onDeliveryUpdated={loadAbout}
            notify={notify}
          />
        )}
      </main>

      {/* Mobile Bottom Nav */}
      <nav className="md:hidden fixed bottom-0 left-0 right-0 z-20 bg-[#0A0A0C]/95 border-t border-white/[0.08] flex justify-around py-2 px-4">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = view === item.id;
          return (
            <button
              key={item.id}
              onClick={() => openView(item.id)}
              className={`flex flex-col items-center gap-1 px-4 py-1 rounded-lg text-xs font-medium cursor-pointer ${
                active ? 'text-[var(--wt-accent)]' : 'text-[#71717A]'
              }`}
            >
              <Icon className="w-4 h-4" strokeWidth={1.5} />
              {item.label}
            </button>
          );
        })}
      </nav>

      {/* Toast */}
      {toast && (
        <div
          className={`fixed bottom-20 md:bottom-6 right-4 z-50 px-4 py-2.5 rounded-lg text-xs font-medium border ${
            toast.isError
              ? 'bg-[#1a0d0e] text-[#E5484D] border-[#E5484D]/30'
              : 'bg-[#18181C] text-[#EDEDED] border-white/[0.12]'
          }`}
        >
          {toast.msg}
        </div>
      )}
    </div>
  );
}
