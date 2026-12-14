import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { DailyReportDto, DictionaryCategory, MemberSummary, WorkEntryDto } from '@cghq/contracts';
import {
  ensurePhysicallyVisitStatus,
  formatPhysicallyVisitEditorText,
  insertEntryInGroupedOrder,
  isNilCommunicationStatus,
  isPhysicallyVisitCategory,
  PHYSICALLY_VISIT_FIXED_LAST_LINE,
  stripPhysicallyVisitFixedLine,
  updateTextKeepingPhysicallyVisitLastLine,
} from '@cghq/document/model';
import { findUnsupportedLatinChars } from '@cghq/document/date';
import { Plus } from 'lucide-react';
import { ApiError, frequentStatusesApi, reportsApi } from '../api/client.js';
import {
  buildCategoryOptions,
  CategorySelectField,
  TableSectionOption,
  TitleSelectField,
} from './CategoryTitleFields.js';
import { appendStatusSuggestion, StatusSuggestionChips } from './StatusSuggestions.js';
import { Alert } from './ui/alert.js';
import { Badge } from './ui/badge.js';
import { Button } from './ui/button.js';
import { Card, CardContent, CardHeader, CardTitle } from './ui/card.js';
import { Label } from './ui/label.js';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from './ui/select.js';
import { Textarea } from './ui/textarea.js';

interface EntryComposerProps {
  teamId: string;
  reportDate: string;
  dictionary: DictionaryCategory[];
  members: MemberSummary[];
  currentMemberId: string;
  currentUserId?: string;
  tableSections?: TableSectionOption[];
  disabled?: boolean;
}

interface StoredDraft {
  categoryName: string;
  titleName: string;
  statusText: string;
  completedByMemberIds: string[];
}

function readJsonStorage<T>(key: string): T | null {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function writeJsonStorage(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors
  }
}

export function EntryComposer({
  teamId,
  reportDate,
  dictionary,
  members,
  currentMemberId,
  currentUserId,
  tableSections = [],
  disabled = false,
}: EntryComposerProps) {
  const queryClient = useQueryClient();
  const { data: frequentStatuses = [] } = useQuery({
    queryKey: ['frequent-statuses', teamId],
    queryFn: () => frequentStatusesApi.list(teamId),
  });
  const [statusFocused, setStatusFocused] = useState(false);
  const draftKey = `cghq:draft:${teamId}:${reportDate}`;
  const lastPairKey = `cghq:lastPair:${teamId}`;

  const activeMembers = useMemo(() => members.filter((m) => m.isActive), [members]);

  const activeCategories = useMemo(
    () => buildCategoryOptions(dictionary, tableSections),
    [dictionary, tableSections],
  );

  const [categoryName, setCategoryName] = useState('');
  const [titleName, setTitleName] = useState('');
  const [isCustomCategory, setIsCustomCategory] = useState(false);
  const [isCustomTitle, setIsCustomTitle] = useState(false);
  const [communicationType, setCommunicationType] = useState<string>('');
  const [statusText, setStatusText] = useState('');
  const [completedByMemberIds, setCompletedByMemberIds] = useState<string[]>(() =>
    currentMemberId ? [currentMemberId] : [],
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const isCommunication = categoryName.trim().toLowerCase() === 'communication';
  const isPhysicallyVisit = isPhysicallyVisitCategory(categoryName);

  function transitionStatusForCategory(nextCatName: string, currentText: string): string {
    if (isPhysicallyVisitCategory(nextCatName)) {
      return formatPhysicallyVisitEditorText(currentText);
    }
    if (isPhysicallyVisit && !stripPhysicallyVisitFixedLine(currentText).trim()) {
      return '';
    }
    return currentText;
  }

  useEffect(() => {
    const savedDraft = readJsonStorage<StoredDraft>(draftKey);
    if (savedDraft && savedDraft.statusText?.trim()) {
      const nextCat = savedDraft.categoryName ?? '';
      setCategoryName(nextCat);
      setTitleName(savedDraft.titleName ?? '');
      setStatusText(
        isPhysicallyVisitCategory(nextCat)
          ? formatPhysicallyVisitEditorText(savedDraft.statusText ?? '')
          : (savedDraft.statusText ?? ''),
      );
      setCompletedByMemberIds(savedDraft.completedByMemberIds ?? []);
      return;
    }

    const lastPair = readJsonStorage<{ categoryName: string; titleName: string }>(lastPairKey);
    const nextCat = lastPair?.categoryName ?? '';
    setCategoryName(nextCat);
    setTitleName(lastPair?.titleName ?? '');
    setStatusText(isPhysicallyVisitCategory(nextCat) ? formatPhysicallyVisitEditorText('') : '');
    setCompletedByMemberIds(currentMemberId ? [currentMemberId] : []);
  }, [draftKey, lastPairKey, currentMemberId]);

  useEffect(() => {
    if (activeCategories.length === 0 || isCustomCategory) return;
    const defaultCategory =
      activeCategories.find((c) => c.name.trim().toLowerCase() === 'support') ??
      activeCategories[0]!;

    const matchedCat = activeCategories.find((c) => c.name === categoryName);
    if (!matchedCat) {
      setCategoryName(defaultCategory.name);
      setStatusText((prev) =>
        isPhysicallyVisitCategory(defaultCategory.name)
          ? formatPhysicallyVisitEditorText(prev)
          : !stripPhysicallyVisitFixedLine(prev).trim()
            ? ''
            : prev,
      );
      if (!isCustomTitle) {
        if (defaultCategory.titles.length === 0) {
          setIsCustomTitle(true);
          setTitleName('');
        } else {
          setTitleName(defaultCategory.titles[0]!.name);
        }
      }
      return;
    }
    if (!isCustomTitle && matchedCat.titles.length > 0) {
      const matchedTitle = matchedCat.titles.find((t) => t.name === titleName);
      if (!matchedTitle) {
        setTitleName(matchedCat.titles[0]!.name);
      }
    }
  }, [activeCategories, categoryName, titleName, isCustomCategory, isCustomTitle]);

  useEffect(() => {
    const hasDraftBody = isPhysicallyVisit
      ? Boolean(stripPhysicallyVisitFixedLine(statusText).trim())
      : Boolean(statusText.trim());
    if (!hasDraftBody) {
      try {
        window.localStorage.removeItem(draftKey);
      } catch {
        // Ignore
      }
      return;
    }
    writeJsonStorage(draftKey, {
      categoryName,
      titleName,
      statusText,
      completedByMemberIds,
    } satisfies StoredDraft);
  }, [draftKey, categoryName, titleName, statusText, completedByMemberIds, isPhysicallyVisit]);

  const selectedCategory = useMemo(
    () => activeCategories.find((c) => c.name === categoryName) ?? activeCategories[0] ?? null,
    [activeCategories, categoryName],
  );

  const titleOptions = selectedCategory?.titles ?? [];

  const unsupportedChars = useMemo(
    () => findUnsupportedLatinChars(`${categoryName}\n${titleName}\n${statusText}`),
    [categoryName, titleName, statusText],
  );

  const createMutation = useMutation({
    mutationFn: (vars: {
      cat: string;
      title: string;
      formattedStatus: string;
      rawStatus: string;
      memberIds: string[];
    }) =>
      reportsApi.createEntry(teamId, reportDate, {
        categoryName: vars.cat,
        titleName: vars.title,
        statusLines: vars.formattedStatus ? [vars.formattedStatus] : [],
        completedByMemberIds: vars.memberIds,
      }),
    onMutate: async (vars) => {
      await queryClient.cancelQueries({ queryKey: ['report', teamId] });
      const previous = queryClient.getQueriesData<{
        report: DailyReportDto;
        dictionary: DictionaryCategory[];
        members: MemberSummary[];
      }>({ queryKey: ['report', teamId, 'workspace'] });

      const baseNowMs = Date.now();
      const assignees = vars.memberIds.length > 0 ? vars.memberIds : [null];
      const memberMap = new Map(members.map((m) => [m.id, m.displayName]));

      const optimisticEntries: WorkEntryDto[] = assignees.map((mId, idx) => ({
        id: `optimistic-${baseNowMs}-${idx}`,
        groupId: 'optimistic-group',
        statusText: vars.formattedStatus,
        completedByMemberId: mId,
        completedByLabel: null,
        completedByDisplay: mId ? (memberMap.get(mId) ?? '') : '',
        position: 999_000 + idx,
        version: 1,
        createdByUserId: currentUserId ?? null,
        createdAt: new Date(baseNowMs + idx).toISOString(),
        updatedAt: new Date(baseNowMs + idx).toISOString(),
      }));

      queryClient.setQueriesData<{
        report: DailyReportDto;
        dictionary: DictionaryCategory[];
        members: MemberSummary[];
      }>({ queryKey: ['report', teamId, 'workspace'] }, (old) => {
        if (!old) return old;
        const groups = [...old.report.groups];
        const allReportEntries = groups.flatMap((g) => g.entries);
        let maxExistingMs = 0;
        for (const entry of allReportEntries) {
          const ms = new Date(entry.createdAt).getTime();
          if (Number.isFinite(ms) && ms > maxExistingMs) {
            maxExistingMs = ms;
          }
        }
        const safeBaseMs = Math.max(baseNowMs, maxExistingMs + 1);
        const adjustedOptimistic = optimisticEntries.map((entry, idx) => ({
          ...entry,
          createdAt: new Date(safeBaseMs + idx).toISOString(),
          updatedAt: new Date(safeBaseMs + idx).toISOString(),
        }));

        const idx = groups.findIndex(
          (g) => g.categoryName === vars.cat && g.titleName === vars.title,
        );
        if (idx >= 0) {
          const target = groups[idx]!;
          let nextEntries = [...target.entries];
          const runningReportEntries = [...allReportEntries];
          for (const optEntry of adjustedOptimistic) {
            nextEntries = insertEntryInGroupedOrder(nextEntries, optEntry, runningReportEntries);
            runningReportEntries.push(optEntry);
          }
          groups[idx] = {
            ...target,
            entries: nextEntries,
          };
        } else {
          groups.push({
            id: `optimistic-group-${baseNowMs}`,
            categoryId: '',
            categoryName: vars.cat,
            titleId: '',
            titleName: vars.title,
            position: (groups.length + 1) * 10,
            numberingMode: vars.cat.toLowerCase() === 'support' ? 'numbered' : 'plain',
            entries: adjustedOptimistic,
          });
        }
        return {
          ...old,
          report: {
            ...old.report,
            groups,
          },
        };
      });

      setErrorMsg(null);
      writeJsonStorage(lastPairKey, { categoryName: vars.cat, titleName: vars.title });
      setIsCustomCategory(false);
      setIsCustomTitle(false);
      setCommunicationType('');
      setStatusText(isPhysicallyVisitCategory(vars.cat) ? formatPhysicallyVisitEditorText('') : '');
      setStatusFocused(false);
      setCompletedByMemberIds(currentMemberId ? [currentMemberId] : []);
      try {
        window.localStorage.removeItem(draftKey);
      } catch {
        // Ignore
      }

      return { previous, vars };
    },
    onError: (err, _vars, context) => {
      if (context?.previous) {
        for (const [key, data] of context.previous) {
          queryClient.setQueryData(key, data);
        }
      }
      if (context?.vars) {
        setStatusText(context.vars.rawStatus);
        setCompletedByMemberIds(context.vars.memberIds);
      }
      setErrorMsg(err instanceof ApiError ? err.message : 'Failed to add entry');
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['report', teamId] });
      void queryClient.invalidateQueries({ queryKey: ['dictionary', teamId] });
    },
  });

  function toggleMember(memberId: string) {
    setCompletedByMemberIds((prev) =>
      prev.includes(memberId) ? prev.filter((id) => id !== memberId) : [...prev, memberId],
    );
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    const cat = categoryName.trim();
    const title = titleName.trim();
    const trimmedStatus = statusText.trim();
    if (!cat || !title || !trimmedStatus) {
      setErrorMsg('Report Category, Title, and Status are required.');
      return;
    }
    const hasCommPrefix = /^(officer|sailor)\s*:/i.test(trimmedStatus);
    let formattedStatus =
      isCommunication && communicationType && !hasCommPrefix
        ? `${communicationType}: ${trimmedStatus}`
        : trimmedStatus;
    if (isPhysicallyVisit) {
      formattedStatus = ensurePhysicallyVisitStatus(formattedStatus);
    }
    const effectiveMemberIds = isNilCommunicationStatus(formattedStatus)
      ? []
      : completedByMemberIds;
    createMutation.mutate({
      cat,
      title,
      formattedStatus,
      rawStatus: statusText,
      memberIds: effectiveMemberIds,
    });
  }

  return (
    <Card className="no-print border-t-2 border-t-primary">
      <form onSubmit={handleSubmit}>
        <CardHeader className="py-2.5">
          <div className="flex items-center gap-2.5">
            <CardTitle>Add Work Entry</CardTitle>
            {disabled && <Badge variant="secondary">Finalized (read-only)</Badge>}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold text-zinc-500">
              Task Completed By (optional):
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              {activeMembers.map((m) => {
                const selected = completedByMemberIds.includes(m.id);
                return (
                  <Button
                    key={m.id}
                    type="button"
                    size="xs"
                    variant={selected ? 'dark' : 'outline'}
                    onClick={() => toggleMember(m.id)}
                    disabled={disabled || createMutation.isPending}
                  >
                    {m.displayName}
                  </Button>
                );
              })}
            </div>
          </div>
        </CardHeader>

        <CardContent className="grid gap-3 pt-3">
          {errorMsg && <Alert variant="destructive">{errorMsg}</Alert>}
          {unsupportedChars.length > 0 && (
            <Alert variant="warning">
              Unsupported non-Latin characters detected ({unsupportedChars.join(' ')}). PDF export
              only supports Latin script (FR-20).
            </Alert>
          )}

          <div className="grid grid-cols-1 items-end gap-3 md:grid-cols-2 lg:grid-cols-[1fr_1.3fr_2.2fr_auto]">
            <CategorySelectField
              value={categoryName}
              categories={activeCategories}
              isCustom={isCustomCategory}
              disabled={disabled || createMutation.isPending}
              onSelectExisting={(nextCatName) => {
                setIsCustomCategory(false);
                setCategoryName(nextCatName);
                setStatusText((prev) => transitionStatusForCategory(nextCatName, prev));
                if (nextCatName.trim().toLowerCase() !== 'communication') {
                  setCommunicationType('');
                }
                const nextCat = activeCategories.find((c) => c.name === nextCatName);
                const nextTitles = nextCat?.titles ?? [];
                if (nextTitles.length === 0) {
                  setIsCustomTitle(true);
                  setTitleName('');
                } else {
                  setIsCustomTitle(false);
                  setTitleName(nextTitles[0]!.name);
                }
              }}
              onCustomChange={(nextVal) => {
                setCategoryName(nextVal);
                setStatusText((prev) => transitionStatusForCategory(nextVal, prev));
                if (nextVal.trim().toLowerCase() !== 'communication') {
                  setCommunicationType('');
                }
              }}
              onToggleCustom={(nextCustom) => {
                if (nextCustom) {
                  setIsCustomCategory(true);
                  setIsCustomTitle(true);
                  setCategoryName('');
                  setTitleName('');
                  setCommunicationType('');
                  setStatusText((prev) => transitionStatusForCategory('', prev));
                  return;
                }
                const fallbackCat = activeCategories[0];
                const nextName = fallbackCat?.name ?? '';
                setIsCustomCategory(false);
                setCategoryName(nextName);
                setStatusText((prev) => transitionStatusForCategory(nextName, prev));
                if (!fallbackCat || fallbackCat.titles.length === 0) {
                  setIsCustomTitle(true);
                  setTitleName('');
                } else {
                  setIsCustomTitle(false);
                  setTitleName(fallbackCat.titles[0]!.name);
                }
              }}
            />

            <TitleSelectField
              value={titleName}
              titles={titleOptions}
              isCustomCategory={isCustomCategory}
              isCustomTitle={isCustomTitle}
              disabled={disabled || createMutation.isPending}
              onSelectExisting={(nextTitle) => {
                setIsCustomTitle(false);
                setTitleName(nextTitle);
              }}
              onCustomChange={setTitleName}
              onToggleCustom={(nextCustom) => {
                if (nextCustom) {
                  setIsCustomTitle(true);
                  setTitleName('');
                } else {
                  setIsCustomTitle(false);
                  setTitleName(titleOptions[0]?.name ?? '');
                }
              }}
            />

            <div className="relative grid gap-1.5 md:col-span-2 lg:col-span-1">
              <Label htmlFor="composer-status">Status</Label>
              <div className={isCommunication ? 'flex flex-col items-stretch gap-2 sm:flex-row sm:items-start' : 'grid'}>
                {isCommunication && (
                  <Select
                    className="w-full shrink-0 sm:w-[148px]"
                    value={communicationType}
                    onValueChange={setCommunicationType}
                    disabled={disabled || createMutation.isPending}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Sailor / Officer" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="Sailor">Sailor</SelectItem>
                      <SelectItem value="Officer">Officer</SelectItem>
                    </SelectContent>
                  </Select>
                )}
                <Textarea
                  id="composer-status"
                  rows={1}
                  className="min-h-[38px] min-w-0 flex-1 resize-y py-1.5"
                  value={statusText}
                  onFocus={() => setStatusFocused(true)}
                  onBlur={() => setStatusFocused(false)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') setStatusFocused(false);
                  }}
                  onChange={(e) => {
                    const el = e.currentTarget;
                    if (!isPhysicallyVisit) {
                      setStatusText(el.value);
                      return;
                    }
                    const res = updateTextKeepingPhysicallyVisitLastLine(statusText, el.value);
                    setStatusText(res.value);
                    if (res.cursorPos !== undefined) {
                      const pos = res.cursorPos;
                      requestAnimationFrame(() => el.setSelectionRange(pos, pos));
                    }
                  }}
                  placeholder={
                    isCommunication
                      ? 'Write details beside Sailor / Officer...'
                      : 'Describe completed work or current status...'
                  }
                  disabled={disabled || createMutation.isPending}
                  required
                />
              </div>
              <StatusSuggestionChips
                variant="popover"
                open={statusFocused && !disabled}
                value={statusText}
                resetKey={`${categoryName}::${titleName}`}
                items={frequentStatuses}
                titleId={
                  activeCategories
                    .find((c) => c.name === categoryName)
                    ?.titles.find((t) => t.name === titleName)?.id
                }
                showAllWhenNoTitle
                onPick={(picked) =>
                  setStatusText((prev) =>
                    appendStatusSuggestion(
                      prev,
                      picked,
                      isPhysicallyVisit ? PHYSICALLY_VISIT_FIXED_LAST_LINE : undefined,
                    ),
                  )
                }
                onClose={() => setStatusFocused(false)}
              />
            </div>

            <Button
              type="submit"
              className="h-9 w-full px-4 md:col-span-2 lg:col-span-1 lg:w-auto"
              disabled={disabled || createMutation.isPending}
            >
              <Plus className="h-4 w-4" />
              {createMutation.isPending ? 'Saving...' : 'Add Entry'}
            </Button>
          </div>
        </CardContent>
      </form>
    </Card>
  );
}
