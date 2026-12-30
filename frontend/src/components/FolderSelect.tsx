import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Folder, Plus, X } from 'lucide-react';

interface Props {
  value: string;
  onChange: (val: string) => void;
  options: string[];
  placeholder?: string;
}

export const FolderSelect: React.FC<Props> = ({
  value,
  onChange,
  options,
  placeholder = 'Folder (optional)',
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState(value);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setQuery(value);
  }, [value]);

  useEffect(() => {
    if (!open) return;
    const onDocDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
        setQuery(value);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        setQuery(value);
      }
    };
    document.addEventListener('mousedown', onDocDown);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open, value]);

  const trimmed = query.trim();
  const filtered = options.filter(
    (opt) => !trimmed || opt.toLowerCase().includes(trimmed.toLowerCase())
  );
  const exactMatch = options.some((opt) => opt.toLowerCase() === trimmed.toLowerCase());

  const select = (next: string) => {
    onChange(next);
    setQuery(next);
    setOpen(false);
  };

  return (
    <div ref={rootRef} className="relative">
      <div className="h-9 w-full bg-black border border-white/[0.08] focus-within:border-[#FF6B00] rounded-lg flex items-center px-2.5 gap-2 transition-colors duration-150">
        <Folder className="w-3.5 h-3.5 text-[#71717A] shrink-0" strokeWidth={1.5} />
        <input
          type="text"
          value={open ? query : value}
          onFocus={() => {
            setQuery(value);
            setOpen(true);
          }}
          onChange={(e) => {
            setQuery(e.target.value);
            onChange(e.target.value);
            if (!open) setOpen(true);
          }}
          placeholder={placeholder}
          maxLength={40}
          className="flex-1 min-w-0 bg-transparent text-[13px] text-[#EDEDED] placeholder-[#71717A] focus:outline-none"
        />
        {value && (
          <button
            type="button"
            onClick={() => select('')}
            aria-label="Clear folder"
            className="text-[#71717A] hover:text-[#EDEDED] cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" strokeWidth={1.5} />
          </button>
        )}
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-label="Toggle folders"
          className="text-[#71717A] hover:text-[#EDEDED] cursor-pointer shrink-0"
        >
          <ChevronDown
            className={`w-3.5 h-3.5 transition-transform duration-150 ${open ? 'rotate-180' : ''}`}
            strokeWidth={1.5}
          />
        </button>
      </div>

      {open && (
        <div className="absolute left-0 right-0 top-full mt-1 z-30 rounded-lg border border-white/[0.12] bg-[#111114] shadow-2xl py-1 max-h-48 overflow-y-auto">
          <button
            type="button"
            onClick={() => select('')}
            className="w-full px-3 py-1.5 flex items-center justify-between gap-2 text-left text-xs text-[#A1A1A6] hover:bg-white/[0.06] hover:text-[#EDEDED] cursor-pointer"
          >
            <span>No folder</span>
            {!value && <Check className="w-3.5 h-3.5 text-[#FF6B00] shrink-0" strokeWidth={1.5} />}
          </button>

          {filtered.map((opt) => (
            <button
              key={opt}
              type="button"
              onClick={() => select(opt)}
              className="w-full px-3 py-1.5 flex items-center justify-between gap-2 text-left text-xs text-[#EDEDED] hover:bg-white/[0.06] cursor-pointer"
            >
              <span className="flex items-center gap-2 min-w-0">
                <Folder className="w-3.5 h-3.5 text-[#71717A] shrink-0" strokeWidth={1.5} />
                <span className="truncate">{opt}</span>
              </span>
              {value.toLowerCase() === opt.toLowerCase() && (
                <Check className="w-3.5 h-3.5 text-[#FF6B00] shrink-0" strokeWidth={1.5} />
              )}
            </button>
          ))}

          {trimmed && !exactMatch && (
            <button
              type="button"
              onClick={() => select(trimmed)}
              className="w-full px-3 py-1.5 flex items-center gap-2 text-left text-xs text-[#FF6B00] hover:bg-[#FF6B00]/10 border-t border-white/[0.06] mt-1 pt-2 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} />
              <span className="truncate">Create folder &ldquo;{trimmed}&rdquo;</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
};
