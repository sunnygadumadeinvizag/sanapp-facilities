"use client";

import * as React from "react";
import { Check, ChevronsUpDown, Loader2, Search, X } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export type SearchableSelectOption = {
  value: string;
  label: string;
  /** Secondary description / metadata shown muted beside or below the label. */
  description?: string;
  /** Backwards-compatible alias for `description`. */
  hint?: string;
  /** Extra hidden keywords included when filtering. */
  keywords?: string;
  disabled?: boolean;
};

export type ComboboxOption = SearchableSelectOption;

export type SearchableSelectProps = {
  options: SearchableSelectOption[];
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  /** Alias for `onValueChange` (matches academics `SearchableCombobox`). */
  onChange?: (value: string) => void;
  name?: string;
  placeholder?: string;
  searchPlaceholder?: string;
  emptyText?: string;
  clearable?: boolean;
  disabled?: boolean;
  required?: boolean;
  loading?: boolean;
  onSearchChange?: (query: string) => void;
  maxResults?: number;
  searchThreshold?: number;
  autoSubmit?: boolean;
  id?: string;
  className?: string;
  contentClassName?: string;
  "aria-label"?: string;
};

/**
 * Unified Searchable Dropdown aligned with academics-management-system's
 * SearchableCombobox: clean shadcn Button trigger, live search input,
 * scrollable option list, keyboard navigation, and optional form integration.
 */
export function SearchableSelect({
  options,
  value: controlledValue,
  defaultValue,
  onValueChange,
  onChange,
  name,
  placeholder = "Select...",
  searchPlaceholder = "Search...",
  emptyText = "No results found.",
  clearable = false,
  disabled = false,
  required = false,
  loading = false,
  onSearchChange,
  maxResults = 100,
  searchThreshold = 0,
  autoSubmit = false,
  id,
  className,
  contentClassName,
  "aria-label": ariaLabel,
}: SearchableSelectProps) {
  const isControlled = controlledValue !== undefined;
  const [internalValue, setInternalValue] = React.useState(defaultValue ?? "");
  const currentValue = isControlled ? controlledValue : internalValue;

  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const [active, setActive] = React.useState(0);

  const inputRef = React.useRef<HTMLInputElement>(null);
  const listRef = React.useRef<HTMLDivElement>(null);
  const formInputRef = React.useRef<HTMLInputElement>(null);
  const listId = `${React.useId()}-list`;

  React.useEffect(() => {
    if (!isControlled && defaultValue !== undefined) {
      setInternalValue(defaultValue);
    }
  }, [defaultValue, isControlled]);

  const withSearch = options.length >= searchThreshold;
  const selected = React.useMemo(
    () => options.find((o) => o.value === currentValue),
    [options, currentValue]
  );

  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    const list =
      withSearch && q
        ? options.filter((o) =>
            `${o.label} ${o.description ?? ""} ${o.hint ?? ""} ${o.keywords ?? ""}`
              .toLowerCase()
              .includes(q)
          )
        : options;
    return list.slice(0, maxResults);
  }, [options, query, withSearch, maxResults]);

  const handleOpenChange = (next: boolean) => {
    if (disabled && next) return;
    setOpen(next);
    if (!next) {
      setQuery("");
    } else {
      const idx = filtered.findIndex((o) => o.value === currentValue);
      setActive(idx >= 0 ? idx : 0);
    }
  };

  React.useEffect(() => {
    setActive(0);
  }, [query]);

  React.useEffect(() => {
    if (!open) return;
    listRef.current
      ?.querySelector<HTMLElement>(`[data-index="${active}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [active, open, filtered.length]);

  const emitChange = (nextVal: string) => {
    if (!isControlled) setInternalValue(nextVal);
    onValueChange?.(nextVal);
    onChange?.(nextVal);
    if (autoSubmit) {
      setTimeout(() => {
        formInputRef.current?.form?.requestSubmit();
      }, 30);
    }
  };

  const selectOption = (option: SearchableSelectOption | undefined) => {
    if (!option || option.disabled) return;
    emitChange(option.value);
    handleOpenChange(false);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive((i) => Math.min(i + 1, Math.max(filtered.length - 1, 0)));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((i) => Math.max(i - 1, 0));
    } else if (event.key === "Home") {
      event.preventDefault();
      setActive(0);
    } else if (event.key === "End") {
      event.preventDefault();
      setActive(Math.max(filtered.length - 1, 0));
    } else if (event.key === "Enter") {
      event.preventDefault();
      const target =
        filtered[active] && !filtered[active].disabled
          ? filtered[active]
          : filtered.find((o) => !o.disabled);
      selectOption(target);
    } else if (event.key === "Escape") {
      event.preventDefault();
      handleOpenChange(false);
    }
  };

  const selectedMeta = selected?.description ?? selected?.hint;

  const trigger = (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          id={id}
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-haspopup="listbox"
          aria-controls={open ? listId : undefined}
          aria-label={ariaLabel}
          disabled={disabled}
          className={cn(
            "w-full justify-between font-normal text-left px-3",
            !selected && "text-muted-foreground",
            className
          )}
        >
          <span className="flex min-w-0 items-center truncate">
            {selected ? (
              <>
                <span className="truncate font-medium text-foreground">{selected.label}</span>
                {selectedMeta ? (
                  <span className="ml-2 hidden truncate text-xs text-muted-foreground sm:inline">
                    {selectedMeta}
                  </span>
                ) : null}
              </>
            ) : (
              <span className="truncate text-muted-foreground">{placeholder}</span>
            )}
          </span>
          <span className="ml-2 flex shrink-0 items-center gap-1">
            {clearable && selected && currentValue !== "" ? (
              <span
                role="button"
                tabIndex={-1}
                aria-label="Clear selection"
                className="rounded-sm p-0.5 hover:bg-muted"
                onMouseDown={(e) => {
                  e.stopPropagation();
                  e.preventDefault();
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  e.preventDefault();
                  emitChange("");
                }}
              >
                <X className="h-3.5 w-3.5 text-muted-foreground" />
              </span>
            ) : null}
            <ChevronsUpDown className="h-4 w-4 opacity-50" />
          </span>
        </Button>
      </PopoverTrigger>
      <PopoverContent
        className={cn(
          "w-[var(--radix-popover-trigger-width)] min-w-[260px] p-0",
          contentClassName
        )}
        align="start"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          (withSearch ? inputRef.current : listRef.current)?.focus();
        }}
        onKeyDown={handleKeyDown}
      >
        {withSearch ? (
          <div className="border-b border-border p-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                ref={inputRef}
                autoFocus
                className="h-9 pl-8"
                placeholder={searchPlaceholder}
                aria-label={searchPlaceholder}
                aria-autocomplete="list"
                aria-controls={listId}
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  onSearchChange?.(e.target.value);
                }}
              />
            </div>
          </div>
        ) : null}

        <div
          ref={listRef}
          id={listId}
          role="listbox"
          tabIndex={-1}
          className="max-h-64 overflow-y-auto p-1 outline-none"
        >
          {loading ? (
            <div className="flex items-center justify-center gap-2 px-3 py-6 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading...
            </div>
          ) : filtered.length === 0 ? (
            <p className="px-3 py-6 text-center text-sm text-muted-foreground">
              {query.trim() ? `No matches for "${query.trim()}"` : emptyText}
            </p>
          ) : (
            <>
              {filtered.map((option, index) => {
                const isSelected = option.value === currentValue;
                const meta = option.description ?? option.hint;
                return (
                  <button
                    key={`${option.value}-${index}`}
                    data-index={index}
                    disabled={option.disabled}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onMouseEnter={() => setActive(index)}
                    onClick={() => selectOption(option)}
                    className={cn(
                      "flex w-full items-start justify-between gap-2 rounded-sm px-2 py-1.5 text-left text-sm outline-none transition-colors hover:bg-accent hover:text-accent-foreground focus:bg-accent focus:text-accent-foreground",
                      (isSelected || index === active) && "bg-accent text-accent-foreground",
                      option.disabled && "cursor-not-allowed opacity-50"
                    )}
                  >
                    <span className="min-w-0">
                      <span className="block truncate font-medium">{option.label}</span>
                      {meta ? (
                        <span className="block truncate text-xs text-muted-foreground">
                          {meta}
                        </span>
                      ) : null}
                    </span>
                    {isSelected ? <Check className="mt-0.5 h-4 w-4 shrink-0" /> : null}
                  </button>
                );
              })}
              {options.length > maxResults && query.trim() === "" ? (
                <p className="px-2 py-1.5 text-xs text-muted-foreground">
                  Type to search among all {options.length} entries
                </p>
              ) : null}
            </>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );

  if (!name) return trigger;

  return (
    <div className="relative w-full">
      <input
        ref={formInputRef}
        type="text"
        tabIndex={-1}
        aria-hidden="true"
        name={name}
        value={currentValue}
        required={required}
        onChange={() => {}}
        className="pointer-events-none absolute inset-x-0 bottom-0 h-px w-full opacity-0"
      />
      {trigger}
    </div>
  );
}

export { SearchableSelect as SearchableCombobox };
