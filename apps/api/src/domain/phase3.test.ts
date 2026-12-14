import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import type { PoolClient } from 'pg';
import {
  insertWorkEntriesGrouped,
  relocateWorkEntryGrouped,
} from '../db/repositories/reports.repo.js';
import {
  assertDateAllowedForCreate,
  assertValidIsoDate,
  diffDaysIso,
  getTeamTodayDate,
} from './timezone.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SQL_DIR = path.resolve(__dirname, '../db/sql');

describe('Phase 3 Timezone, Date Rules & SQL Hygiene', () => {
  it('computes team local YYYY-MM-DD correctly across midnight boundaries', () => {
    // 2026-11-05 18:30:00 UTC is 2026-11-06 00:30:00 in Asia/Dhaka (+06:00)
    const utcEvening = new Date('2026-11-05T18:30:00Z');
    assert.equal(getTeamTodayDate('UTC', utcEvening), '2026-11-05');
    assert.equal(getTeamTodayDate('Asia/Dhaka', utcEvening), '2026-11-06');
  });

  it('validates ISO calendar dates and rejects impossible dates', () => {
    assert.equal(assertValidIsoDate(' 2026-11-05 '), '2026-11-05');
    assert.throws(() => assertValidIsoDate('2026-13-01'), BadRequestException);
    assert.throws(() => assertValidIsoDate('2026-02-30'), BadRequestException);
    assert.throws(() => assertValidIsoDate('05-11-2026'), BadRequestException);
  });

  it('computes day differences and enforces FR-5 backfill rules', () => {
    assert.equal(diffDaysIso('2026-11-15', '2026-11-08'), 7);
    assert.equal(diffDaysIso('2026-11-15', '2026-11-16'), -1);

    // Future date blocked for everyone
    assert.throws(
      () => assertDateAllowedForCreate('2026-11-16', '2026-11-15', 'lead'),
      BadRequestException,
    );
    assert.throws(
      () => assertDateAllowedForCreate('2026-11-16', '2026-11-15', 'member'),
      BadRequestException,
    );

    // Member: up to 7 days allowed, 8+ days forbidden
    assertDateAllowedForCreate('2026-11-15', '2026-11-15', 'member');
    assertDateAllowedForCreate('2026-11-08', '2026-11-15', 'member');
    assert.throws(
      () => assertDateAllowedForCreate('2026-11-07', '2026-11-15', 'member'),
      ForbiddenException,
    );

    // Team Lead: unlimited backfill allowed
    assertDateAllowedForCreate('2025-01-01', '2026-11-15', 'lead');
  });

  it('includes dictionary.sql.ts and reports.sql.ts in raw SQL directory', () => {
    const files = fs.readdirSync(SQL_DIR).filter((f) => f.endsWith('.sql.ts'));
    assert.ok(files.includes('dictionary.sql.ts'));
    assert.ok(files.includes('reports.sql.ts'));
  });

  it('inserts and relocates work entries into chronological person groups via repository helpers', async () => {
    type StoredRow = {
      id: string;
      group_id: string;
      status_text: string;
      completed_by_member_id: string | null;
      completed_by_label: string | null;
      member_display_name: string | null;
      position: number;
      version: number;
      created_by_user_id: string | null;
      created_at: string;
      updated_at: string;
    };

    const rows: StoredRow[] = [
      {
        id: 'm1',
        group_id: 'g1',
        status_text: 'M task 1',
        completed_by_member_id: 'mem-m',
        completed_by_label: null,
        member_display_name: 'Mahmuda',
        position: 10,
        version: 1,
        created_by_user_id: 'usr-m',
        created_at: '2026-12-14T09:00:00Z',
        updated_at: '2026-12-14T09:00:00Z',
      },
      {
        id: 'z1',
        group_id: 'g1',
        status_text: 'Z task 1',
        completed_by_member_id: 'mem-z',
        completed_by_label: null,
        member_display_name: 'Zahed',
        position: 20,
        version: 1,
        created_by_user_id: 'usr-z',
        created_at: '2026-12-14T09:05:00Z',
        updated_at: '2026-12-14T09:05:00Z',
      },
    ];

    const fakeConn = {
      query: async (sql: string, params: unknown[] = []) => {
        if (sql.includes('FROM work_entries we')) {
          const sorted = [...rows].sort((a, b) => a.position - b.position);
          return { rows: sorted, rowCount: sorted.length };
        }
        if (sql.includes('INSERT INTO work_entries')) {
          rows.push({
            id: String(params[0]),
            group_id: String(params[1]),
            status_text: String(params[2]),
            completed_by_member_id: (params[3] as string | null) ?? null,
            completed_by_label: (params[4] as string | null) ?? null,
            member_display_name: null,
            position: Number(params[5]),
            version: 1,
            created_by_user_id: (params[6] as string | null) ?? null,
            created_at: '2026-12-14T09:10:00Z',
            updated_at: '2026-12-14T09:10:00Z',
          });
          return { rows: [], rowCount: 1 };
        }
        if (sql.includes('UPDATE work_entries') && sql.includes('SET position')) {
          const target = rows.find((r) => r.id === String(params[1]));
          if (target) target.position = Number(params[0]);
          return { rows: [], rowCount: target ? 1 : 0 };
        }
        return { rows: [], rowCount: 0 };
      },
    } as unknown as PoolClient;

    await insertWorkEntriesGrouped(fakeConn, 'rep-1', 'g1', [
      {
        id: 'm2',
        statusText: 'M task 2',
        completedByMemberId: 'mem-m',
        completedByLabel: null,
        createdByUserId: 'usr-m',
      },
      {
        id: 's1',
        statusText: 'S task 1',
        completedByMemberId: 'mem-s',
        completedByLabel: null,
        createdByUserId: 'usr-s',
      },
    ]);

    const afterInsert = [...rows].sort((a, b) => a.position - b.position);
    assert.deepEqual(
      afterInsert.map((r) => [r.id, r.position]),
      [
        ['m1', 10],
        ['m2', 20],
        ['z1', 30],
        ['s1', 40],
      ],
    );

    // Reassigning s1 to Mahmuda moves s1 into Mahmuda's chronological block.
    const sRow = rows.find((r) => r.id === 's1')!;
    sRow.completed_by_member_id = 'mem-m';
    await relocateWorkEntryGrouped(fakeConn, 'rep-1', 'g1', {
      id: sRow.id,
      completedByMemberId: 'mem-m',
      completedByLabel: null,
      createdByUserId: sRow.created_by_user_id,
      createdAt: sRow.created_at,
    });

    const afterRelocate = [...rows].sort((a, b) => a.position - b.position);
    assert.deepEqual(
      afterRelocate.map((r) => [r.id, r.position]),
      [
        ['m1', 10],
        ['m2', 20],
        ['s1', 30],
        ['z1', 40],
      ],
    );
  });
});
