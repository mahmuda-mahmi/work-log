import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ActiveAuthSession, FollowupItemDto, FollowupStatus } from '@cghq/contracts';
import { ArrowDown, ArrowUp, ArrowUpRight, Pencil, Plus, Trash2 } from 'lucide-react';
import { ApiError, dictionaryApi, followupsApi, teamsApi } from '../api/client.js';
import {
  buildCategoryOptions,
  CategorySelectField,
  TitleSelectField,
} from '../components/CategoryTitleFields.js';
import { Alert } from '../components/ui/alert.js';
import { Badge } from '../components/ui/badge.js';
import { Button } from '../components/ui/button.js';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card.js';
import { Checkbox } from '../components/ui/checkbox.js';
import { ConfirmDialog } from '../components/ui/confirm-dialog.js';
import { Input } from '../components/ui/input.js';
import { Label } from '../components/ui/label.js';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../components/ui/select.js';
import { Skeleton } from '../components/ui/skeleton.js';
import { Textarea } from '../components/ui/textarea.js';

interface FollowupsScreenProps {
  session: ActiveAuthSession;
}

interface EditRowState {
  id: string;
  categoryName: string;
  titleName: string;
  isCustomCategory: boolean;
  isCustomTitle: boolean;
  status: FollowupStatus;
  statusText: string;
  completedByMemberId: string;
  completedByLabel: string;
  version: number;
}

const CUSTOM_LABEL_SENTINEL = '__custom__';

export function FollowupsScreen({ session }: FollowupsScreenProps) {
  const queryClient = useQueryClient();
  const teamId = session.team.id;

  const [includeArchived, setIncludeArchived] = useState(false);
  const [showAddForm, setShowAddForm] = useState(false);
  const [categoryName, setCategoryName] = useState('');
  const [titleName, setTitleName] = useState('');
  const [isAddCustomCategory, setIsAddCustomCategory] = useState(false);
  const [isAddCustomTitle, setIsAddCustomTitle] = useState(false);
  const [statusText, setStatusText] = useState('');
  const [completedByMemberId, setCompletedByMemberId] = useState<string>('');
  const [completedByLabel, setCompletedByLabel] = useState('As Previous');
  const [editing, setEditing] = useState<EditRowState | null>(null);
  const [movingToDaily, setMovingToDaily] = useState<{
    id: string;
    categoryName: string;
    titleName: string;
    statusText: string;
  } | null>(null);
  const [deleteTargetId, setDeleteTargetId] = useState<string | null>(null);
  const [removeAllOpen, setRemoveAllOpen] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const followupsQuery = useQuery({
    queryKey: ['followups', teamId, includeArchived],
    queryFn: () => followupsApi.list(teamId, includeArchived),
    staleTime: 0,
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: 'always',
    refetchOnReconnect: true,
  });

  const dictionaryQuery = useQuery({
    queryKey: ['dictionary', teamId],
    queryFn: () => dictionaryApi.list(teamId),
  });

  const membersQuery = useQuery({
    queryKey: ['members', teamId],
    queryFn: () => teamsApi.listMembers(teamId),
  });

  const activeCategories = useMemo(
    () => buildCategoryOptions(dictionaryQuery.data ?? []),
    [dictionaryQuery.data],
  );

  useEffect(() => {
    if (activeCategories.length === 0 || isAddCustomCategory) return;
    const matchedCat = activeCategories.find((c) => c.name === categoryName);
    if (!matchedCat) {
      const firstCat = activeCategories[0]!;
      setCategoryName(firstCat.name);
      if (!isAddCustomTitle) {
        if (firstCat.titles.length === 0) {
          setIsAddCustomTitle(true);
          setTitleName('');
        } else {
          setTitleName(firstCat.titles[0]!.name);
        }
      }
      return;
    }
    if (
      !isAddCustomTitle &&
      matchedCat.titles.length > 0 &&
      !matchedCat.titles.some((t) => t.name === titleName)
    ) {
      setTitleName(matchedCat.titles[0]!.name);
    }
  }, [activeCategories, categoryName, titleName, isAddCustomCategory, isAddCustomTitle]);

  const titleOptions = useMemo(() => {
    const cat = activeCategories.find((c) => c.name === categoryName);
    return cat?.titles ?? [];
  }, [activeCategories, categoryName]);

  const createMutation = useMutation({
    mutationFn: () =>
      followupsApi.create(teamId, {
        categoryName: categoryName.trim(),
        titleName: titleName.trim(),
        statusText: statusText.trim(),
        completedByMemberId: completedByMemberId || null,
        completedByLabel: completedByMemberId ? null : completedByLabel.trim() || 'As Previous',
      }),
    onSuccess: () => {
      setErrorMsg(null);
      setStatusText('');
      setIsAddCustomCategory(false);
      setIsAddCustomTitle(false);
      setShowAddForm(false);
      void queryClient.invalidateQueries({ queryKey: ['followups', teamId] });
      void queryClient.invalidateQueries({ queryKey: ['report', teamId] });
      void queryClient.invalidateQueries({ queryKey: ['dictionary', teamId] });
    },
    onError: (err) => {
      setErrorMsg(err instanceof ApiError ? err.message : 'Failed to create follow-up');
    },
  });

  const updateMutation = useMutation({
    mutationFn: (payload: EditRowState) =>
      followupsApi.update(teamId, payload.id, {
        categoryName: payload.categoryName.trim(),
        titleName: payload.titleName.trim(),
        status: payload.status,
        statusText: payload.statusText.trim(),
        completedByMemberId: payload.completedByMemberId || null,
        completedByLabel: payload.completedByMemberId
          ? null
          : payload.completedByLabel.trim() || 'As Previous',
        version: payload.version,
      }),
    onSuccess: () => {
      setErrorMsg(null);
      setEditing(null);
      void queryClient.invalidateQueries({ queryKey: ['followups', teamId] });
      void queryClient.invalidateQueries({ queryKey: ['report', teamId] });
      void queryClient.invalidateQueries({ queryKey: ['dictionary', teamId] });
    },
    onError: (err) => {
      setErrorMsg(err instanceof ApiError ? err.message : 'Failed to update follow-up');
    },
  });

  const archiveMutation = useMutation({
    mutationFn: (id: string) => followupsApi.archive(teamId, id),
    onSuccess: () => {
      setDeleteTargetId(null);
      void queryClient.invalidateQueries({ queryKey: ['followups', teamId] });
      void queryClient.invalidateQueries({ queryKey: ['report', teamId] });
    },
  });

  const removeAllMutation = useMutation({
    mutationFn: () => followupsApi.removeAll(teamId),
    onSuccess: (res) => {
      setRemoveAllOpen(false);
      setSuccessMsg(`Removed ${res.removedCount} follow-up item(s).`);
      void queryClient.invalidateQueries({ queryKey: ['followups', teamId] });
      void queryClient.invalidateQueries({ queryKey: ['report', teamId] });
    },
    onError: (err) => {
      setRemoveAllOpen(false);
      setErrorMsg(err instanceof ApiError ? err.message : 'Failed to remove all follow-ups');
    },
  });

  const moveToDailyMutation = useMutation({
    mutationFn: (payload: { id: string; statusText: string }) =>
      followupsApi.moveToDaily(teamId, payload.id, payload.statusText.trim()),
    onSuccess: () => {
      setMovingToDaily(null);
      setErrorMsg(null);
      setSuccessMsg("Moved to today's Daily Work.");
      void queryClient.invalidateQueries({ queryKey: ['followups', teamId] });
      void queryClient.invalidateQueries({ queryKey: ['report', teamId] });
    },
    onError: (err) => {
      setErrorMsg(err instanceof ApiError ? err.message : 'Failed to move to Daily Work');
    },
  });

  const reorderMutation = useMutation({
    mutationFn: (ids: string[]) => followupsApi.reorder(teamId, { ids }),
    onSuccess: () => {
      setErrorMsg(null);
      void queryClient.invalidateQueries({ queryKey: ['followups', teamId] });
      void queryClient.invalidateQueries({ queryKey: ['report', teamId] });
    },
    onError: (err) => {
      setErrorMsg(err instanceof ApiError ? err.message : 'Failed to reorder follow-ups');
    },
  });

  const activeMembers = (membersQuery.data ?? []).filter((m) => m.isActive);
  const items = followupsQuery.data ?? [];
  const activeItems = items.filter((item) => item.status !== 'archived');

  function moveFollowupItem<T>(list: T[], index: number, delta: -1 | 1): T[] {
    const nextIdx = index + delta;
    if (nextIdx < 0 || nextIdx >= list.length) return list;
    const copy = [...list];
    const [picked] = copy.splice(index, 1);
    copy.splice(nextIdx, 0, picked!);
    return copy;
  }

  function startEdit(item: FollowupItemDto) {
    setErrorMsg(null);
    const hasCat = activeCategories.some((c) => c.name === item.categoryName);
    setEditing({
      id: item.id,
      categoryName: item.categoryName,
      titleName: item.titleName,
      isCustomCategory: !hasCat && Boolean(item.categoryName),
      isCustomTitle: false,
      status: item.status,
      statusText: item.statusText,
      completedByMemberId: item.completedByMemberId ?? '',
      completedByLabel: item.completedByLabel ?? 'As Previous',
      version: item.version,
    });
  }

  function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    if (!categoryName.trim() || !titleName.trim() || !statusText.trim()) {
      setErrorMsg('Report Category, Title, and Status are required.');
      return;
    }
    createMutation.mutate();
  }

  function statusBadgeVariant(status: FollowupStatus) {
    if (status === 'open') return 'default';
    if (status === 'in_progress') return 'warning';
    if (status === 'done') return 'success';
    return 'secondary';
  }

  function renderEditFollowupBox(idx: number) {
    if (!editing) return null;
    const currentEdit = editing;
    const editCat = activeCategories.find((c) => c.name === currentEdit.categoryName);
    const editTitles = editCat?.titles ?? [];
    const usesCustomLabel = !currentEdit.completedByMemberId;
    return (
      <div className="grid gap-3 rounded-md border border-primary-border border-l-4 border-l-primary bg-white p-3.5">
        <div className="border-b border-zinc-100 pb-2 text-xs font-bold text-zinc-950">
          Editing Follow-up #{idx + 1}
        </div>
        <div
          className={`grid grid-cols-1 gap-3 sm:grid-cols-2 ${
            usesCustomLabel ? 'lg:grid-cols-5' : 'lg:grid-cols-4'
          }`}
        >
          <CategorySelectField
            value={currentEdit.categoryName}
            categories={activeCategories}
            isCustom={currentEdit.isCustomCategory}
            onSelectExisting={(nextCatName) => {
              const nextCat = activeCategories.find((c) => c.name === nextCatName);
              const nextTitles = nextCat?.titles ?? [];
              setEditing({
                ...currentEdit,
                isCustomCategory: false,
                categoryName: nextCatName,
                isCustomTitle: nextTitles.length === 0,
                titleName: nextTitles[0]?.name ?? '',
              });
            }}
            onCustomChange={(val) =>
              setEditing({
                ...currentEdit,
                categoryName: val,
              })
            }
            onToggleCustom={(nextCustom) => {
              if (nextCustom) {
                setEditing({
                  ...currentEdit,
                  isCustomCategory: true,
                  isCustomTitle: true,
                  categoryName: '',
                  titleName: '',
                });
                return;
              }
              const fallbackCat = activeCategories[0];
              setEditing({
                ...currentEdit,
                isCustomCategory: false,
                categoryName: fallbackCat?.name ?? '',
                isCustomTitle: !fallbackCat || fallbackCat.titles.length === 0,
                titleName: fallbackCat?.titles[0]?.name ?? '',
              });
            }}
          />

          <TitleSelectField
            value={currentEdit.titleName}
            titles={editTitles}
            isCustomCategory={currentEdit.isCustomCategory}
            isCustomTitle={currentEdit.isCustomTitle}
            onSelectExisting={(val) =>
              setEditing({
                ...currentEdit,
                isCustomTitle: false,
                titleName: val,
              })
            }
            onCustomChange={(val) =>
              setEditing({
                ...currentEdit,
                titleName: val,
              })
            }
            onToggleCustom={(nextCustom) =>
              setEditing({
                ...currentEdit,
                isCustomTitle: nextCustom,
                titleName: nextCustom ? '' : (editTitles[0]?.name ?? ''),
              })
            }
          />

          <div className="grid gap-1.5">
            <Label>Follow-up State</Label>
            <Select
              value={currentEdit.status}
              onValueChange={(val) =>
                setEditing({ ...currentEdit, status: val as FollowupStatus })
              }
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="open">Open (carry forward)</SelectItem>
                <SelectItem value="in_progress">In Progress (carry forward)</SelectItem>
                <SelectItem value="done">Done (stop carrying forward)</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="grid gap-1.5">
            <Label>Task Completed By</Label>
            <Select
              value={currentEdit.completedByMemberId || CUSTOM_LABEL_SENTINEL}
              onValueChange={(val) =>
                setEditing({
                  ...currentEdit,
                  completedByMemberId: val === CUSTOM_LABEL_SENTINEL ? '' : val,
                })
              }
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={CUSTOM_LABEL_SENTINEL}>
                  Custom label ({currentEdit.completedByLabel.trim() || 'As Previous'})
                </SelectItem>
                {activeMembers.map((m) => (
                  <SelectItem key={m.id} value={m.id}>
                    {m.displayName}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {usesCustomLabel && (
            <div className="grid gap-1.5">
              <Label htmlFor={`edit-followup-label-${currentEdit.id}`}>Custom Label</Label>
              <Input
                id={`edit-followup-label-${currentEdit.id}`}
                value={currentEdit.completedByLabel}
                onChange={(e) =>
                  setEditing({
                    ...currentEdit,
                    completedByLabel: e.target.value,
                  })
                }
                placeholder="As Previous"
                maxLength={80}
              />
            </div>
          )}
        </div>

        <div className="grid gap-1.5">
          <Label>Status</Label>
          <Textarea
            rows={3}
            value={currentEdit.statusText}
            onChange={(e) => setEditing({ ...currentEdit, statusText: e.target.value })}
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            disabled={
              updateMutation.isPending ||
              !currentEdit.categoryName.trim() ||
              !currentEdit.titleName.trim() ||
              !currentEdit.statusText.trim()
            }
            onClick={() => updateMutation.mutate(currentEdit)}
          >
            {updateMutation.isPending ? 'Saving…' : 'Save Changes'}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setEditing(null)}
          >
            Cancel
          </Button>
        </div>
      </div>
    );
  }

  function renderMoveToDailyBox(idx: number) {
    if (!movingToDaily) return null;
    return (
      <div className="grid gap-3 rounded-md border border-primary-border border-l-4 border-l-primary bg-white p-3.5">
        <div className="border-b border-zinc-100 pb-2 text-xs font-bold text-zinc-950">
          Move Follow-up #{idx + 1} to Today&apos;s Daily Work ({movingToDaily.categoryName} /{' '}
          {movingToDaily.titleName})
        </div>
        <div className="grid gap-1.5">
          <Label>Updated Status for Today&apos;s Report</Label>
          <Textarea
            rows={2}
            value={movingToDaily.statusText}
            onChange={(e) => setMovingToDaily({ ...movingToDaily, statusText: e.target.value })}
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            disabled={moveToDailyMutation.isPending || !movingToDaily.statusText.trim()}
            onClick={() =>
              moveToDailyMutation.mutate({
                id: movingToDaily.id,
                statusText: movingToDaily.statusText,
              })
            }
          >
            <ArrowUpRight className="h-3.5 w-3.5" />
            {moveToDailyMutation.isPending ? 'Moving…' : "Move to Today's Daily Work"}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setMovingToDaily(null)}
          >
            Cancel
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3.5">
      {errorMsg && <Alert variant="destructive">{errorMsg}</Alert>}
      {successMsg && <Alert variant="success">{successMsg}</Alert>}

      {showAddForm && (
        <Card className="border-t-2 border-t-primary">
          <form onSubmit={handleCreate}>
            <CardHeader className="py-2.5">
              <CardTitle>Add New Follow-up Item</CardTitle>
              <Button
                type="button"
                variant="outline"
                size="xs"
                onClick={() => setShowAddForm(false)}
              >
                Close
              </Button>
            </CardHeader>
            <CardContent className="grid gap-3 pt-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <CategorySelectField
                  value={categoryName}
                  categories={activeCategories}
                  isCustom={isAddCustomCategory}
                  onSelectExisting={(nextCatName) => {
                    setIsAddCustomCategory(false);
                    setCategoryName(nextCatName);
                    const nextCat = activeCategories.find((c) => c.name === nextCatName);
                    const nextTitles = nextCat?.titles ?? [];
                    if (nextTitles.length === 0) {
                      setIsAddCustomTitle(true);
                      setTitleName('');
                    } else {
                      setIsAddCustomTitle(false);
                      setTitleName(nextTitles[0]!.name);
                    }
                  }}
                  onCustomChange={setCategoryName}
                  onToggleCustom={(nextCustom) => {
                    if (nextCustom) {
                      setIsAddCustomCategory(true);
                      setIsAddCustomTitle(true);
                      setCategoryName('');
                      setTitleName('');
                      return;
                    }
                    const fallbackCat = activeCategories[0];
                    setIsAddCustomCategory(false);
                    setCategoryName(fallbackCat?.name ?? '');
                    if (!fallbackCat || fallbackCat.titles.length === 0) {
                      setIsAddCustomTitle(true);
                      setTitleName('');
                    } else {
                      setIsAddCustomTitle(false);
                      setTitleName(fallbackCat.titles[0]!.name);
                    }
                  }}
                />

                <TitleSelectField
                  value={titleName}
                  titles={titleOptions}
                  isCustomCategory={isAddCustomCategory}
                  isCustomTitle={isAddCustomTitle}
                  onSelectExisting={(nextTitle) => {
                    setIsAddCustomTitle(false);
                    setTitleName(nextTitle);
                  }}
                  onCustomChange={setTitleName}
                  onToggleCustom={(nextCustom) => {
                    if (nextCustom) {
                      setIsAddCustomTitle(true);
                      setTitleName('');
                    } else {
                      setIsAddCustomTitle(false);
                      setTitleName(titleOptions[0]?.name ?? '');
                    }
                  }}
                />

                <div className="grid gap-1.5">
                  <Label>Task Completed By</Label>
                  <Select
                    value={completedByMemberId || CUSTOM_LABEL_SENTINEL}
                    onValueChange={(val) =>
                      setCompletedByMemberId(val === CUSTOM_LABEL_SENTINEL ? '' : val)
                    }
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={CUSTOM_LABEL_SENTINEL}>
                        As Previous (or custom label)
                      </SelectItem>
                      {activeMembers.map((m) => (
                        <SelectItem key={m.id} value={m.id}>
                          {m.displayName}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                {!completedByMemberId && (
                  <div className="grid gap-1.5">
                    <Label htmlFor="followup-custom-label">Custom Label</Label>
                    <Input
                      id="followup-custom-label"
                      value={completedByLabel}
                      onChange={(e) => setCompletedByLabel(e.target.value)}
                      placeholder="As Previous"
                    />
                  </div>
                )}
              </div>

              <div className="grid gap-1.5">
                <Label htmlFor="followup-status">Status</Label>
                <Textarea
                  id="followup-status"
                  rows={2}
                  value={statusText}
                  onChange={(e) => setStatusText(e.target.value)}
                  placeholder="Describe pending follow-up action..."
                  required
                />
              </div>

              <div className="flex justify-end">
                <Button type="submit" size="sm" disabled={createMutation.isPending}>
                  <Plus className="h-3.5 w-3.5" />
                  {createMutation.isPending ? 'Adding…' : 'Add Follow-up'}
                </Button>
              </div>
            </CardContent>
          </form>
        </Card>
      )}

      <Card className="border-t-2 border-t-primary">
        <CardHeader className="py-3">
          <div>
            <CardTitle>Follow-up Items</CardTitle>
            <CardDescription className="mt-0.5">
              Active follow-ups carry forward automatically into daily reports unless edited or
              deleted.
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex h-8 cursor-pointer items-center gap-2 text-xs font-medium text-zinc-700 select-none">
              <Checkbox
                checked={includeArchived}
                onCheckedChange={(checked) => setIncludeArchived(Boolean(checked))}
              />
              <span>Show archived</span>
            </label>
            <Button type="button" size="sm" onClick={() => setShowAddForm((v) => !v)}>
              <Plus className="h-3.5 w-3.5" />
              {showAddForm ? 'Close Form' : 'New Follow-up'}
            </Button>
            {items.length > 0 && (
              <Button
                type="button"
                variant="destructive"
                size="sm"
                disabled={removeAllMutation.isPending}
                onClick={() => setRemoveAllOpen(true)}
              >
                <Trash2 className="h-3.5 w-3.5" />
                Remove All
              </Button>
            )}
          </div>
        </CardHeader>

        <CardContent className="p-3">
          {followupsQuery.isLoading ? (
            <div className="grid gap-2.5 py-1">
              {[0, 1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-12 w-full" />
              ))}
            </div>
          ) : items.length === 0 ? (
            <p className="text-sm text-zinc-500">
              No follow-up items. Reports will omit the follow-up table until you add items.
            </p>
          ) : (
            <>
              <div className="grid gap-3 md:hidden">
                {items.map((item, idx) => {
                  const isEditingThis = editing?.id === item.id;
                  if (isEditingThis) {
                    return <div key={item.id}>{renderEditFollowupBox(idx)}</div>;
                  }
                  if (movingToDaily?.id === item.id) {
                    return <div key={item.id}>{renderMoveToDailyBox(idx)}</div>;
                  }

                  const activeIdx =
                    item.status !== 'archived'
                      ? activeItems.findIndex((x) => x.id === item.id)
                      : -1;

                  return (
                    <div
                      key={item.id}
                      className="grid gap-2.5 rounded-lg border border-zinc-200 bg-white p-3"
                    >
                      <div className="flex items-start justify-between gap-2 border-b border-zinc-100 pb-2">
                        <div className="flex min-w-0 items-start gap-2">
                          <span className="mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-primary-border bg-accent text-xs font-extrabold text-primary-text">
                            {idx + 1}
                          </span>
                          <div className="min-w-0">
                            <div className="text-sm font-bold text-zinc-950">{item.categoryName}</div>
                            <div className="text-xs font-medium text-zinc-600">{item.titleName}</div>
                          </div>
                        </div>
                        {item.status !== 'archived' && (
                          <div className="flex shrink-0 items-center gap-1">
                            <Button
                              type="button"
                              variant="outline"
                              size="icon-xs"
                              title="Move follow-up up"
                              disabled={activeIdx <= 0 || reorderMutation.isPending}
                              onClick={() =>
                                reorderMutation.mutate(
                                  moveFollowupItem(activeItems, activeIdx, -1).map((x) => x.id),
                                )
                              }
                            >
                              <ArrowUp className="h-3 w-3" />
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              size="icon-xs"
                              title="Move follow-up down"
                              disabled={
                                activeIdx === -1 ||
                                activeIdx >= activeItems.length - 1 ||
                                reorderMutation.isPending
                              }
                              onClick={() =>
                                reorderMutation.mutate(
                                  moveFollowupItem(activeItems, activeIdx, 1).map((x) => x.id),
                                )
                              }
                            >
                              <ArrowDown className="h-3 w-3" />
                            </Button>
                          </div>
                        )}
                      </div>

                      <div className="whitespace-pre-wrap text-sm leading-relaxed text-zinc-950">
                        {item.statusText}
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge variant={statusBadgeVariant(item.status)} size="sm">
                          {item.status}
                        </Badge>
                        <Badge variant="secondary" size="sm" className="normal-case">
                          {item.completedByDisplay}
                        </Badge>
                      </div>

                      {item.status !== 'archived' && (
                        <div className="flex flex-wrap items-center gap-1.5 border-t border-zinc-100 pt-2">
                          <Button
                            type="button"
                            variant="outline"
                            size="xs"
                            onClick={() => {
                              setSuccessMsg(null);
                              setMovingToDaily({
                                id: item.id,
                                categoryName: item.categoryName,
                                titleName: item.titleName,
                                statusText: item.statusText,
                              });
                            }}
                          >
                            <ArrowUpRight className="h-3 w-3" />
                            Move to Daily
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="xs"
                            onClick={() => startEdit(item)}
                          >
                            <Pencil className="h-3 w-3" />
                            Edit
                          </Button>
                          <Button
                            type="button"
                            variant="destructive"
                            size="xs"
                            className="ml-auto"
                            disabled={archiveMutation.isPending}
                            onClick={() => setDeleteTargetId(item.id)}
                          >
                            <Trash2 className="h-3 w-3" />
                            Delete
                          </Button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              <div className="hidden w-full overflow-visible rounded-md border border-zinc-200 bg-white md:block">
                <table className="w-full table-fixed border-collapse text-sm">
                  <thead>
                    <tr className="bg-zinc-950 text-white border-b-2 border-b-primary">
                      <th className="w-[5%] border-r border-zinc-800 px-2.5 py-2.5 text-center text-xs font-bold">
                        Ser
                      </th>
                      <th className="w-[14%] border-r border-zinc-800 px-2.5 py-2.5 text-left text-xs font-bold">
                        Report Category
                      </th>
                      <th className="w-[19%] border-r border-zinc-800 px-2.5 py-2.5 text-left text-xs font-bold">
                        Title
                      </th>
                      <th className="w-[34%] border-r border-zinc-800 px-2.5 py-2.5 text-left text-xs font-bold">
                        Status
                      </th>
                      <th className="w-[14%] border-r border-zinc-800 px-2.5 py-2.5 text-left text-xs font-bold">
                        Task Completed By
                      </th>
                      <th className="w-[14%] px-2.5 py-2.5 text-right text-xs font-bold">
                        Actions
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((item, idx) => {
                      const isEditingThis = editing?.id === item.id;
                      if (isEditingThis && editing) {
                        return (
                          <tr key={item.id} className="border-b border-zinc-200 last:border-b-0">
                            <td colSpan={6} className="bg-zinc-50 p-3">
                              {renderEditFollowupBox(idx)}
                            </td>
                          </tr>
                        );
                      }

                      if (movingToDaily?.id === item.id) {
                        return (
                          <tr key={item.id} className="border-b border-zinc-200">
                            <td colSpan={6} className="bg-zinc-50 p-3">
                              {renderMoveToDailyBox(idx)}
                            </td>
                          </tr>
                        );
                      }

                      const activeIdx =
                        item.status !== 'archived'
                          ? activeItems.findIndex((x) => x.id === item.id)
                          : -1;

                      return (
                        <tr key={item.id} className="border-b border-zinc-200 last:border-b-0">
                          <td className="border-r border-zinc-200 p-2.5 text-center align-top">
                            <span className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-primary-border bg-accent text-xs font-extrabold text-primary-text">
                              {idx + 1}
                            </span>
                            {item.status !== 'archived' && (
                              <div className="mt-1.5 flex items-center justify-center gap-1">
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="icon-xs"
                                  className="h-6 w-6"
                                  title="Move follow-up up"
                                  disabled={activeIdx <= 0 || reorderMutation.isPending}
                                  onClick={() =>
                                    reorderMutation.mutate(
                                      moveFollowupItem(activeItems, activeIdx, -1).map((x) => x.id),
                                    )
                                  }
                                >
                                  <ArrowUp className="h-3 w-3" />
                                </Button>
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="icon-xs"
                                  className="h-6 w-6"
                                  title="Move follow-up down"
                                  disabled={
                                    activeIdx === -1 ||
                                    activeIdx >= activeItems.length - 1 ||
                                    reorderMutation.isPending
                                  }
                                  onClick={() =>
                                    reorderMutation.mutate(
                                      moveFollowupItem(activeItems, activeIdx, 1).map((x) => x.id),
                                    )
                                  }
                                >
                                  <ArrowDown className="h-3 w-3" />
                                </Button>
                              </div>
                            )}
                          </td>
                          <td className="border-r border-zinc-200 p-2.5 font-bold text-zinc-950 align-top">
                            {item.categoryName}
                          </td>
                          <td className="border-r border-zinc-200 p-2.5 font-medium text-zinc-700 align-top">
                            {item.titleName}
                          </td>
                          <td className="border-r border-zinc-200 p-2.5 align-top">
                            <div className="whitespace-pre-wrap text-zinc-950 leading-relaxed">
                              {item.statusText}
                            </div>
                            <Badge
                              variant={statusBadgeVariant(item.status)}
                              size="sm"
                              className="mt-2"
                            >
                              {item.status}
                            </Badge>
                          </td>
                          <td className="border-r border-zinc-200 p-2.5 align-top">
                            <Badge variant="secondary" size="sm" className="normal-case">
                              {item.completedByDisplay}
                            </Badge>
                          </td>
                          <td className="p-2.5 align-top">
                            {item.status !== 'archived' && (
                              <div className="flex flex-wrap items-center justify-end gap-1">
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="icon-xs"
                                  title="Move to today's Daily Work"
                                  onClick={() => {
                                    setSuccessMsg(null);
                                    setMovingToDaily({
                                      id: item.id,
                                      categoryName: item.categoryName,
                                      titleName: item.titleName,
                                      statusText: item.statusText,
                                    });
                                  }}
                                >
                                  <ArrowUpRight className="h-3 w-3" />
                                </Button>
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="icon-xs"
                                  title="Edit follow-up"
                                  onClick={() => startEdit(item)}
                                >
                                  <Pencil className="h-3 w-3" />
                                </Button>
                                <Button
                                  type="button"
                                  variant="destructive"
                                  size="icon-xs"
                                  title="Delete follow-up"
                                  disabled={archiveMutation.isPending}
                                  onClick={() => setDeleteTargetId(item.id)}
                                >
                                  <Trash2 className="h-3 w-3" />
                                </Button>
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      <ConfirmDialog
        open={Boolean(deleteTargetId)}
        onOpenChange={(open) => {
          if (!open) setDeleteTargetId(null);
        }}
        title="Delete Follow-up Item"
        description="Archive and remove this follow-up item from future daily reports?"
        confirmLabel="Delete Follow-up"
        destructive
        pending={archiveMutation.isPending}
        onConfirm={() => {
          if (deleteTargetId) archiveMutation.mutate(deleteTargetId);
        }}
      />

      <ConfirmDialog
        open={removeAllOpen}
        onOpenChange={setRemoveAllOpen}
        title="Remove All Follow-ups"
        description={`Archive and remove all ${items.length} follow-up item(s) at once? Reports will not show a follow-up table until new items are added.`}
        confirmLabel="Remove All"
        destructive
        pending={removeAllMutation.isPending}
        onConfirm={() => removeAllMutation.mutate()}
      />
    </div>
  );
}
