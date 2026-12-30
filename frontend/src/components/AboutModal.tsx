import React, { useEffect } from 'react';
import type { AboutInfo, BrandConfig } from '../types';
import { X } from 'lucide-react';

interface Props {
  open: boolean;
  onClose: () => void;
  brand: BrandConfig;
  about: AboutInfo | null;
  isAdmin: boolean;
  onOpenAdminAbout: () => void;
}

export const AboutModal: React.FC<Props> = ({
  open,
  onClose,
  brand,
  about,
  isAdmin,
  onOpenAdminAbout,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const version = about?.version || '1.1.3';
  const deliveryParts = ['Push'];
  if (about?.delivery.sms) deliveryParts.push('SMS');
  if (about?.delivery.signal) deliveryParts.push('Signal');

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-[2px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`About ${brand.app_name}`}
    >
      <div
        className="w-full max-w-md rounded-xl border border-white/[0.12] bg-[#111114] text-[#EDEDED] overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 flex items-center justify-between border-b border-white/[0.08]">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src={brand.logo_url || '/icons/icon-96x96.png'}
              alt={brand.app_name}
              className="w-10 h-10 rounded-lg border border-white/[0.1] object-contain shrink-0"
            />
            <div className="min-w-0">
              <div className="text-sm font-semibold text-[#EDEDED] truncate">{brand.app_name}</div>
              <div className="text-xs text-[#71717A]">Powered by Rookery</div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="w-7 h-7 rounded-md inline-flex items-center justify-center text-[#71717A] hover:text-[#EDEDED] hover:bg-white/[0.06] cursor-pointer"
          >
            <X className="w-4 h-4" strokeWidth={1.5} />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className="rounded-lg border border-white/[0.08] bg-[#0A0A0C] px-3.5 py-2.5 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-[#A1A1A6]">Version</span>
              <div className="flex items-center gap-2">
                <span className="font-mono text-xs tabular-nums font-medium text-[#EDEDED]">v{version}</span>
                {about?.update_available && about.latest_version ? (
                  <span className="text-xs px-1.5 py-0.5 rounded bg-[#FF6B00]/15 text-[#FF6B00]">
                    Not up to date
                  </span>
                ) : (
                  <span className="text-xs px-1.5 py-0.5 rounded bg-[#30A46C]/15 text-[#30A46C]">
                    Up to date
                  </span>
                )}
              </div>
            </div>
            {about?.update_available && about.latest_version && (
              <p className="text-xs text-[#A1A1A6]">
                You are on release <span className="font-mono text-[#EDEDED]">v{version}</span>. The current release is{' '}
                <a
                  href={about.release_url}
                  target="_blank"
                  rel="noreferrer"
                  className="font-mono text-[#FF6B00] font-medium hover:underline"
                >
                  v{about.latest_version}
                </a>
              </p>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2.5 text-xs">
            <div className="rounded-lg border border-white/[0.08] bg-[#0A0A0C] px-3 py-2">
              <div className="text-[#71717A]">Config</div>
              <div className="font-mono text-[#D4D4D8] mt-0.5">{about?.config_source || 'env'}</div>
            </div>
            <div className="rounded-lg border border-white/[0.08] bg-[#0A0A0C] px-3 py-2">
              <div className="text-[#71717A]">Branding</div>
              <div className={`font-mono mt-0.5 ${about?.has_custom_logo ? 'text-[#30A46C]' : 'text-[#D4D4D8]'}`}>
                {about?.has_custom_logo ? 'persistent' : 'default'}
              </div>
            </div>
            <div className="rounded-lg border border-white/[0.08] bg-[#0A0A0C] px-3 py-2">
              <div className="text-[#71717A]">Delivery</div>
              <div className="font-mono text-[#D4D4D8] mt-0.5">{deliveryParts.join(' · ')}</div>
            </div>
            <div className="rounded-lg border border-white/[0.08] bg-[#0A0A0C] px-3 py-2">
              <div className="text-[#71717A]">License</div>
              <div className="font-mono text-[#D4D4D8] mt-0.5">{about?.license || 'AGPL-3.0'}</div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1 text-xs">
            <div className="flex items-center gap-4 text-[#A1A1A6]">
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
              {isAdmin && (
                <button
                  type="button"
                  onClick={onOpenAdminAbout}
                  className="text-[#FF6B00] hover:text-[#ff8533] cursor-pointer"
                >
                  Diagnostics
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={onClose}
              className="h-8 px-3 rounded-md text-xs font-medium bg-[#FF6B00] text-black hover:bg-[#e55f00] cursor-pointer"
            >
              Done
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
