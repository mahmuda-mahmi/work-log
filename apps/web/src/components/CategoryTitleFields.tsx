import type { DictionaryCategory } from '@cghq/contracts';
import { List } from 'lucide-react';
import { Button } from './ui/button.js';
import { Input } from './ui/input.js';
import { Label } from './ui/label.js';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from './ui/select.js';

export interface TableSectionOption {
  categoryName: string;
  titleName: string;
}

const CUSTOM_SENTINEL = '__custom__';

/**
 * Merges all active dictionary categories and titles (including followup-scoped and
 * empty categories) with any active table sections, keeping table sections ordered first.
 */
export function buildCategoryOptions(
  dictionary: DictionaryCategory[],
  tableSections: TableSectionOption[] = [],
): DictionaryCategory[] {
  const merged: DictionaryCategory[] = dictionary
    .filter((c) => c.isActive)
    .map((c) => ({
      ...c,
      titles: c.titles.filter((t) => t.isActive),
    }));

  for (const sec of tableSections) {
    const catName = sec.categoryName.trim();
    const titleName = sec.titleName.trim();
    if (!catName) continue;

    let existingCat = merged.find(
      (c) => c.name.trim().toLowerCase() === catName.toLowerCase(),
    );
    if (!existingCat) {
      existingCat = {
        id: `section:${catName}`,
        name: catName,
        position: 0,
        isActive: true,
        titles: [],
      };
      merged.push(existingCat);
    }
    if (
      titleName &&
      !existingCat.titles.some((t) => t.name.trim().toLowerCase() === titleName.toLowerCase())
    ) {
      existingCat.titles.push({
        id: `section-title:${catName}:${titleName}`,
        categoryId: existingCat.id,
        name: titleName,
        position: 0,
        isActive: true,
        scope: 'daily',
      });
    }
  }

  if (tableSections.length === 0) return merged;

  const sectionOrder = new Map<string, number>();
  tableSections.forEach((sec, idx) => {
    const key = sec.categoryName.trim().toLowerCase();
    if (key && !sectionOrder.has(key)) {
      sectionOrder.set(key, idx);
    }
  });

  return merged.sort((a, b) => {
    const aOrd = sectionOrder.get(a.name.trim().toLowerCase());
    const bOrd = sectionOrder.get(b.name.trim().toLowerCase());
    if (aOrd !== undefined && bOrd !== undefined) return aOrd - bOrd;
    if (aOrd !== undefined) return -1;
    if (bOrd !== undefined) return 1;
    return 0;
  });
}

interface CategorySelectFieldProps {
  value: string;
  categories: DictionaryCategory[];
  isCustom: boolean;
  onSelectExisting: (categoryName: string) => void;
  onCustomChange: (categoryName: string) => void;
  onToggleCustom: (nextCustom: boolean) => void;
  disabled?: boolean;
  label?: string;
}

export function CategorySelectField({
  value,
  categories,
  isCustom,
  onSelectExisting,
  onCustomChange,
  onToggleCustom,
  disabled = false,
  label = 'Report Category',
}: CategorySelectFieldProps) {
  const hasCurrentInList =
    !value || categories.some((c) => c.name.trim().toLowerCase() === value.trim().toLowerCase());

  return (
    <div className="grid gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <Label>{label}</Label>
        {!disabled &&
          (isCustom ? (
            categories.length > 0 && (
              <button
                type="button"
                className="text-[11px] font-semibold text-zinc-600 hover:underline cursor-pointer"
                onClick={() => onToggleCustom(false)}
              >
                Choose existing
              </button>
            )
          ) : (
            <button
              type="button"
              className="text-[11px] font-semibold text-primary-text hover:underline cursor-pointer"
              onClick={() => onToggleCustom(true)}
            >
              + New category
            </button>
          ))}
      </div>

      {isCustom ? (
        <div className="flex items-center gap-1.5">
          <Input
            value={value}
            onChange={(e) => onCustomChange(e.target.value)}
            placeholder="Type new category…"
            disabled={disabled}
            maxLength={80}
            autoFocus
          />
          {categories.length > 0 && (
            <Button
              type="button"
              variant="outline"
              size="icon"
              title="Choose from existing categories"
              aria-label="Choose from existing categories"
              disabled={disabled}
              onClick={() => onToggleCustom(false)}
            >
              <List className="h-4 w-4" />
            </Button>
          )}
        </div>
      ) : (
        <Select
          value={value}
          onValueChange={(nextVal) => {
            if (nextVal === CUSTOM_SENTINEL) {
              onToggleCustom(true);
              return;
            }
            onSelectExisting(nextVal);
          }}
          disabled={disabled}
        >
          <SelectTrigger>
            <SelectValue placeholder="Select category" />
          </SelectTrigger>
          <SelectContent>
            {!hasCurrentInList && <SelectItem value={value}>{value}</SelectItem>}
            {categories.map((cat) => (
              <SelectItem key={cat.id} value={cat.name}>
                {cat.name}
              </SelectItem>
            ))}
            <SelectItem value={CUSTOM_SENTINEL}>+ Add new category…</SelectItem>
          </SelectContent>
        </Select>
      )}
    </div>
  );
}

interface TitleSelectFieldProps {
  value: string;
  titles: DictionaryCategory['titles'];
  isCustomCategory: boolean;
  isCustomTitle: boolean;
  onSelectExisting: (titleName: string) => void;
  onCustomChange: (titleName: string) => void;
  onToggleCustom: (nextCustom: boolean) => void;
  disabled?: boolean;
  label?: string;
}

export function TitleSelectField({
  value,
  titles,
  isCustomCategory,
  isCustomTitle,
  onSelectExisting,
  onCustomChange,
  onToggleCustom,
  disabled = false,
  label = 'Title',
}: TitleSelectFieldProps) {
  const showInput = isCustomCategory || isCustomTitle;
  const hasCurrentInList =
    !value || titles.some((t) => t.name.trim().toLowerCase() === value.trim().toLowerCase());

  return (
    <div className="grid gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <Label>{label}</Label>
        {!disabled &&
          !isCustomCategory &&
          (isCustomTitle ? (
            titles.length > 0 && (
              <button
                type="button"
                className="text-[11px] font-semibold text-zinc-600 hover:underline cursor-pointer"
                onClick={() => onToggleCustom(false)}
              >
                Choose existing
              </button>
            )
          ) : (
            <button
              type="button"
              className="text-[11px] font-semibold text-primary-text hover:underline cursor-pointer"
              onClick={() => onToggleCustom(true)}
            >
              + New title
            </button>
          ))}
      </div>

      {showInput ? (
        <div className="flex items-center gap-1.5">
          <Input
            value={value}
            onChange={(e) => onCustomChange(e.target.value)}
            placeholder="Type new title…"
            disabled={disabled}
            maxLength={120}
            autoFocus={!isCustomCategory}
          />
          {!isCustomCategory && titles.length > 0 && (
            <Button
              type="button"
              variant="outline"
              size="icon"
              title="Choose from existing titles"
              aria-label="Choose from existing titles"
              disabled={disabled}
              onClick={() => onToggleCustom(false)}
            >
              <List className="h-4 w-4" />
            </Button>
          )}
        </div>
      ) : (
        <Select
          value={value}
          onValueChange={(nextVal) => {
            if (nextVal === CUSTOM_SENTINEL) {
              onToggleCustom(true);
              return;
            }
            onSelectExisting(nextVal);
          }}
          disabled={disabled}
        >
          <SelectTrigger>
            <SelectValue placeholder="Select title" />
          </SelectTrigger>
          <SelectContent>
            {!hasCurrentInList && <SelectItem value={value}>{value}</SelectItem>}
            {titles.map((t) => (
              <SelectItem key={t.id} value={t.name}>
                {t.name}
              </SelectItem>
            ))}
            <SelectItem value={CUSTOM_SENTINEL}>+ Add new title…</SelectItem>
          </SelectContent>
        </Select>
      )}
    </div>
  );
}
