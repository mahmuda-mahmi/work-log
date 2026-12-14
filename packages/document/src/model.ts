import { formatReportDate } from './date.js';
import { FONT, HEADER, PAGE, TABLE } from './tokens.js';

export type NumberingMode = 'numbered' | 'plain';
export type DocumentFontFamily = 'Times New Roman';

export interface ReportEntryInput {
  categoryName: string;
  titleName: string;
  statusText: string;
  completedBy: string;
  numberingMode?: NumberingMode;
}

export interface FollowupRowInput {
  categoryName: string;
  titleName: string;
  statusText: string;
  completedBy: string;
}

export interface ReportDocumentInput {
  documentTitle?: string;
  reportDate: string; // YYYY-MM-DD
  preparedBy: string;
  logoBytes?: Buffer | Uint8Array | null;
  fontFamily?: DocumentFontFamily;
  fontSizePt?: number;
  entries: ReportEntryInput[];
  followups: FollowupRowInput[];
}

export interface DocumentRow {
  /** Present on first row of a group; empty on continuation rows */
  ser: string;
  category: string;
  title: string;
  status: string;
  completedBy: string;
  /** Group metadata for vertical merges in DOCX and continuation handling in PDF */
  groupMerge: 'none' | 'restart' | 'continue';
  /** Numbered prefix (e.g. "1.") when mode === 'numbered' */
  statusPrefix?: string;
}

export interface DocumentModel {
  documentTitle: string;
  reportDate: string;
  formattedDate: string;
  preparedBy: string;
  logoBytes: Uint8Array | null;
  mainRows: DocumentRow[];
  followupRows: DocumentRow[];
  hasFollowups: boolean;
  fontFamily: DocumentFontFamily;
  fontSizePt: number;
  page: typeof PAGE;
  header: typeof HEADER;
  table: typeof TABLE;
}

function normalizeGroupKey(category: string, title: string): string {
  return `${category.trim().toLowerCase()}\u0000${title.trim().toLowerCase()}`;
}

function capitalizeFirst(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return '';
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

export const PHYSICALLY_VISIT_FIXED_LAST_LINE = 'Goodwill visit.';

export function isPhysicallyVisitCategory(categoryName: string): boolean {
  return categoryName.trim().toLowerCase() === 'physically visit';
}

/**
 * Strips any standalone "Goodwill visit." line or segment so it never duplicates
 * above the fixed last line.
 */
export function stripPhysicallyVisitFixedLine(statusText: string): string {
  const normalizedLines = statusText.replace(/\r\n/g, '\n').split('\n');
  const keptLines: string[] = [];

  for (const rawLine of normalizedLines) {
    let line = rawLine.trimEnd();
    if (/^\s*goodwill\s+visit\.?\s*$/i.test(line)) {
      continue;
    }
    line = line
      .replace(/,\s*goodwill\s+visit\.?\s*(?=,|$)/gi, '')
      .replace(/^\s*goodwill\s+visit\.?\s*,\s*/gi, '')
      .trimEnd();
    if (line.trim()) {
      keptLines.push(line);
    }
  }

  return keptLines.join('\n').trimEnd();
}

/**
 * Ensures "Goodwill visit." is always fixed on the exact last line for Physically Visit entries.
 */
export function ensurePhysicallyVisitStatus(statusText: string): string {
  const body = stripPhysicallyVisitFixedLine(statusText);
  return body ? `${body}\n${PHYSICALLY_VISIT_FIXED_LAST_LINE}` : PHYSICALLY_VISIT_FIXED_LAST_LINE;
}

/**
 * Formats an editor value for Physically Visit so there is always an editable body line
 * above the fixed "\nGoodwill visit." last line.
 */
export function formatPhysicallyVisitEditorText(statusText: string): string {
  const body = stripPhysicallyVisitFixedLine(statusText);
  return `${body}\n${PHYSICALLY_VISIT_FIXED_LAST_LINE}`;
}

/**
 * Protects the fixed "\nGoodwill visit." last line during textarea edits: edits above it
 * stay untouched, while deletions or trailing edits redirect text cleanly into the body above.
 */
export function updateTextKeepingPhysicallyVisitLastLine(
  prevValue: string,
  nextValue: string,
): { value: string; cursorPos?: number } {
  const suffix = `\n${PHYSICALLY_VISIT_FIXED_LAST_LINE}`;
  if (nextValue.endsWith(suffix)) {
    return { value: nextValue };
  }
  if (!nextValue.trim()) {
    return { value: suffix, cursorPos: 0 };
  }
  if (prevValue.endsWith(suffix) && nextValue.startsWith(prevValue)) {
    const typedAfter = nextValue.slice(prevValue.length);
    const prevBody = prevValue.slice(0, prevValue.length - suffix.length);
    const needsComma =
      Boolean(prevBody) &&
      !prevBody.endsWith('\n') &&
      !typedAfter.startsWith('\n') &&
      !/^[.,;\s]/.test(typedAfter);
    const nextBody = `${prevBody}${needsComma ? ', ' : ''}${typedAfter}`;
    return { value: `${nextBody}${suffix}`, cursorPos: nextBody.length };
  }

  const withoutTrailingJoin = nextValue.replace(/\s*goodwill\s+visit\.?\s*$/i, '');
  const cleanedBody = stripPhysicallyVisitFixedLine(withoutTrailingJoin);
  return { value: `${cleanedBody}${suffix}`, cursorPos: cleanedBody.length };
}

/**
 * Returns true when a Communication status explicitly states there was no communication
 * (e.g., "Officer: Nil" or "Sailor: Nil"), in which case Task Completed By stays blank.
 */
export function isNilCommunicationStatus(statusText: string): boolean {
  return /^(officer|sailor)\s*:\s*nil\.?$/i.test(statusText.trim());
}

/**
 * Ensures Communication entries always place Officer rows above Sailor rows
 * while preserving relative order within each group.
 */
export function sortCommunicationItems<T extends { statusText: string }>(items: readonly T[]): T[] {
  const rank = (statusText: string): number => {
    const trimmed = statusText.trim().toLowerCase();
    if (/^officer\s*:/.test(trimmed)) return 0;
    if (/^sailor\s*:/.test(trimmed)) return 2;
    return 1;
  };
  return [...items].sort((a, b) => rank(a.statusText) - rank(b.statusText));
}

export interface EntryPersonIdentity {
  id: string;
  completedByMemberId: string | null;
  completedByLabel: string | null;
  createdByUserId: string | null;
  createdAt: string | Date;
  position?: number;
}

export interface EntryFirstSeen {
  timeMs: number;
  position: number;
  id: string;
}

/**
 * Returns a stable person key for grouping entries by contributor ("Task Completed By" member,
 * fallback custom label, or creator user ID). System-seeded rows without an author return null.
 */
export function getEntryPersonKey(
  entry: Pick<EntryPersonIdentity, 'completedByMemberId' | 'completedByLabel' | 'createdByUserId'>,
): string | null {
  if (entry.completedByMemberId) {
    return `member:${entry.completedByMemberId}`;
  }
  const label = entry.completedByLabel?.trim();
  if (label) {
    return `label:${label.toLowerCase()}`;
  }
  if (entry.createdByUserId) {
    return `user:${entry.createdByUserId}`;
  }
  return null;
}

function toEntryTimeMs(createdAt: string | Date): number {
  const ms = createdAt instanceof Date ? createdAt.getTime() : new Date(createdAt).getTime();
  return Number.isFinite(ms) ? ms : 0;
}

function toEntryFirstSeen(entry: EntryPersonIdentity): EntryFirstSeen {
  return {
    timeMs: toEntryTimeMs(entry.createdAt),
    position: entry.position ?? Number.MAX_SAFE_INTEGER,
    id: entry.id,
  };
}

function compareEntryFirstSeen(a: EntryFirstSeen, b: EntryFirstSeen): number {
  if (a.timeMs !== b.timeMs) return a.timeMs - b.timeMs;
  if (a.position !== b.position) return a.position - b.position;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * Builds each person's earliest entry timestamp of the day across all active report entries.
 */
export function buildPersonFirstEntryMap(
  reportEntries: readonly EntryPersonIdentity[],
): Map<string, EntryFirstSeen> {
  const map = new Map<string, EntryFirstSeen>();
  for (const entry of reportEntries) {
    const key = getEntryPersonKey(entry);
    if (!key) continue;
    const candidate = toEntryFirstSeen(entry);
    const existing = map.get(key);
    if (!existing || compareEntryFirstSeen(candidate, existing) < 0) {
      map.set(key, candidate);
    }
  }
  return map;
}

/**
 * Computes where a new (or reassigned) entry should be placed inside a group so each person's
 * entries remain contiguous and ordered chronologically by their first entry time of the day.
 */
export function computeGroupedInsertIndex<T extends EntryPersonIdentity>(
  existingEntries: readonly T[],
  newEntry: EntryPersonIdentity,
  firstEntryByPerson: ReadonlyMap<string, EntryFirstSeen>,
): number {
  const newKey = getEntryPersonKey(newEntry);
  if (!newKey) {
    return existingEntries.length;
  }

  // Keep a person's entries contiguous by appending right after their existing block in this group.
  const firstIdx = existingEntries.findIndex((entry) => getEntryPersonKey(entry) === newKey);
  if (firstIdx !== -1) {
    let insertAt = firstIdx + 1;
    while (
      insertAt < existingEntries.length &&
      getEntryPersonKey(existingEntries[insertAt]!) === newKey
    ) {
      insertAt += 1;
    }
    return insertAt;
  }

  // Otherwise place before the first person in this group whose first entry of the day came later.
  const newFirstSeen = firstEntryByPerson.get(newKey) ?? toEntryFirstSeen(newEntry);
  for (let i = 0; i < existingEntries.length; i += 1) {
    const other = existingEntries[i]!;
    const otherKey = getEntryPersonKey(other);
    if (!otherKey) {
      return i;
    }
    const otherFirstSeen = firstEntryByPerson.get(otherKey) ?? toEntryFirstSeen(other);
    if (compareEntryFirstSeen(otherFirstSeen, newFirstSeen) > 0) {
      return i;
    }
  }

  return existingEntries.length;
}

/**
 * Inserts `newEntry` into its chronological person group while keeping other blocks and manual
 * within-block order intact.
 */
export function insertEntryInGroupedOrder<T extends EntryPersonIdentity>(
  existingGroupEntries: readonly T[],
  newEntry: T,
  reportEntries: readonly EntryPersonIdentity[],
): T[] {
  const cleanedGroup = existingGroupEntries.filter((entry) => entry.id !== newEntry.id);
  const cleanedReport = reportEntries.filter((entry) => entry.id !== newEntry.id);
  const firstEntryByPerson = buildPersonFirstEntryMap(cleanedReport);
  const insertAt = computeGroupedInsertIndex(cleanedGroup, newEntry, firstEntryByPerson);
  return [...cleanedGroup.slice(0, insertAt), newEntry, ...cleanedGroup.slice(insertAt)];
}

/**
 * Builds the deterministic DocumentModel consumed by both DOCX and PDF renderers.
 * Implements PRD FR-7 (grouping & Ser), Q1 (zero-padded date), Q2 (individual Completed By),
 * and Q4 (empty follow-up "None" row).
 */
export function buildDocumentModel(input: ReportDocumentInput): DocumentModel {
  const { headerDate } = formatReportDate(input.reportDate);

  // Group entries by trimmed, case-insensitive (category, title) preserving first-appearance order
  const groups = new Map<
    string,
    {
      category: string;
      title: string;
      numberingMode: NumberingMode;
      items: ReportEntryInput[];
    }
  >();

  for (const entry of input.entries) {
    const key = normalizeGroupKey(entry.categoryName, entry.titleName);
    let group = groups.get(key);
    if (!group) {
      group = {
        category: capitalizeFirst(entry.categoryName),
        title: capitalizeFirst(entry.titleName),
        numberingMode: entry.numberingMode ?? 'numbered',
        items: [],
      };
      groups.set(key, group);
    }
    group.items.push(entry);
  }

  const mainRows: DocumentRow[] = [];
  let serCounter = 0;

  for (const group of groups.values()) {
    if (group.items.length === 0) continue;
    serCounter += 1;
    const serStr = String(serCounter);
    const orderedItems =
      group.category.trim().toLowerCase() === 'communication'
        ? sortCommunicationItems(group.items)
        : group.items;
    const isSingle = orderedItems.length === 1;

    orderedItems.forEach((item, idx) => {
      const status = isPhysicallyVisitCategory(group.category)
        ? ensurePhysicallyVisitStatus(item.statusText)
        : item.statusText.trim();
      mainRows.push({
        ser: idx === 0 ? serStr : '',
        category: idx === 0 ? group.category : '',
        title: idx === 0 ? group.title : '',
        status,
        completedBy: isNilCommunicationStatus(status) ? '' : item.completedBy.trim(),
        groupMerge: isSingle ? 'none' : idx === 0 ? 'restart' : 'continue',
        statusPrefix: group.numberingMode === 'numbered' ? `${idx + 1}.` : undefined,
      });
    });
  }

  const followupRows: DocumentRow[] = input.followups.map((item, idx) => ({
    ser: String(idx + 1),
    category: capitalizeFirst(item.categoryName),
    title: capitalizeFirst(item.titleName),
    status: item.statusText.trim(),
    completedBy: item.completedBy.trim(),
    groupMerge: 'none',
  }));

  return {
    documentTitle: (input.documentTitle ?? 'Work Log Daily Report').trim(),
    reportDate: input.reportDate,
    formattedDate: headerDate,
    preparedBy: input.preparedBy.trim(),
    logoBytes: input.logoBytes ? Uint8Array.from(input.logoBytes) : null,
    mainRows,
    followupRows,
    hasFollowups: input.followups.length > 0,
    fontFamily: 'Times New Roman',
    fontSizePt: FONT.bodyPt,
    page: PAGE,
    header: HEADER,
    table: TABLE,
  };
}
