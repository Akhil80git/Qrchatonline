import { Check, Search, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { filterLanguages, type LanguageOption } from '../utils/languages';

interface LanguagePickerProps {
  selectedCode: string | null;
  onSelect: (code: string) => void;
  onClose?: () => void;
  peerName?: string;
}

export function LanguagePicker({
  selectedCode,
  onSelect,
  onClose,
  peerName,
}: LanguagePickerProps) {
  const [query, setQuery] = useState('');
  const [highlighted, setHighlighted] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const matches = useMemo(() => filterLanguages(query), [query]);

  useEffect(() => {
    setHighlighted(0);
  }, [query]);

  useEffect(() => {
    // Only autofocus when opened as an explicit modal switcher; avoid covering small screens with keyboard on initial load.
    if (onClose) {
      inputRef.current?.focus();
    }
  }, [onClose]);

  const pick = (lang: LanguageOption) => {
    onSelect(lang.code);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlighted((i) => Math.min(i + 1, Math.max(0, matches.length - 1)));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlighted((i) => Math.max(i - 1, 0));
    } else if (e.key === 'Enter' && matches[highlighted]) {
      e.preventDefault();
      pick(matches[highlighted]);
    } else if (e.key === 'Escape' && onClose) {
      e.preventDefault();
      onClose();
    }
  };

  return (
    <div className="w-full max-w-md rounded-3xl border border-white/15 bg-[#0F0F16] p-5 sm:p-6">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-semibold tracking-tight text-white">
            Choose your language
          </h2>
          <p className="mt-1 text-sm leading-relaxed text-zinc-400">
            {peerName
              ? `Every message with ${peerName}—sent or received—will appear in this language.`
              : 'Every message you send or receive will appear in this language.'}
          </p>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close language selector"
            className="-mr-1.5 -mt-1.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-zinc-400 transition-colors hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
      </div>

      {/* Type-to-search input */}
      <div className="relative mt-4">
        <Search
          className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400"
          aria-hidden="true"
        />
        <input
          ref={inputRef}
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="Type a language (e.g. Hindi, Tamil, English)…"
          aria-label="Search languages"
          className="h-12 w-full rounded-xl border border-white/12 bg-[#14141A] pl-10 pr-10 text-sm text-zinc-100 placeholder:text-zinc-500 outline-none focus:border-violet-400/40 focus:ring-2 focus:ring-violet-400/15"
        />
        {query && (
          <button
            type="button"
            onClick={() => setQuery('')}
            aria-label="Clear search"
            className="absolute right-1.5 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-lg text-zinc-400 hover:text-white"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
      </div>

      {/* Scrollable dropdown list: English + 22 Scheduled Languages of India */}
      <div className="mt-2.5 flex items-center justify-between text-xs text-zinc-500">
        <span>English &amp; 22 Indian languages</span>
        <span className="tabular-nums text-zinc-400">{matches.length} shown</span>
      </div>

      <ul
        role="listbox"
        aria-label="Available languages"
        className="mt-2 max-h-64 divide-y divide-white/[0.06] overflow-y-auto rounded-2xl border border-white/10 bg-[#0A0A0F] sm:max-h-72"
      >
        {matches.length === 0 ? (
          <li className="px-4 py-8 text-center text-sm text-zinc-400">
            No matching language found.
          </li>
        ) : (
          matches.map((lang, idx) => {
            const isSelected = selectedCode?.toLowerCase() === lang.code.toLowerCase();
            const isFocused = idx === highlighted && query.trim().length > 0;
            return (
              <li key={lang.code} role="option" aria-selected={isSelected}>
                <button
                  type="button"
                  onClick={() => pick(lang)}
                  className={`flex min-h-[48px] w-full items-center justify-between gap-3 px-4 py-2.5 text-left transition-colors focus-visible:bg-white/[0.06] focus-visible:outline-none ${
                    isSelected
                      ? 'bg-[#1F182B] text-violet-100'
                      : isFocused
                        ? 'bg-white/[0.08] text-white'
                        : 'text-zinc-100 hover:bg-white/[0.05]'
                  }`}
                >
                  <span className="min-w-0 truncate text-[15px] font-medium">
                    {lang.nativeName}
                  </span>
                  <span className="flex shrink-0 items-center gap-2 text-xs text-zinc-400">
                    <span>{lang.name}</span>
                    {isSelected && (
                      <Check className="h-4 w-4 text-violet-300/85" aria-hidden="true" />
                    )}
                  </span>
                </button>
              </li>
            );
          })
        )}
      </ul>
    </div>
  );
}
