import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import AdmZip from 'adm-zip';
import { PDFDocument } from 'pdf-lib';
import {
  buildDocumentModel,
  buildExportFileName,
  findUnsupportedLatinChars,
  formatReportDate,
  renderDocx,
  renderPdf,
} from './index.ts';
import {
  ensurePhysicallyVisitStatus,
  insertEntryInGroupedOrder,
  updateTextKeepingPhysicallyVisitLastLine,
  type EntryPersonIdentity,
} from './model.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LOGO_PATH = path.resolve(__dirname, '../assets/default-logo.png');

describe('@cghq/document Phase 1 Format Proof', () => {
  it('formats zero-padded dates and export filenames per Q1 & PRD §4.5', () => {
    const { headerDate, fileDate } = formatReportDate('2026-11-05');
    assert.equal(headerDate, '05 November 2026');
    assert.equal(fileDate, '05_November_2026');

    assert.equal(
      buildExportFileName({ reportDate: '2026-11-05', format: 'pdf' }),
      'CGHQ_Team_Work_Status_05_November_2026.pdf',
    );
    assert.equal(
      buildExportFileName({
        reportDate: '2026-11-05',
        format: 'docx',
        revision: 2,
        isSuperseded: true,
      }),
      'CGHQ_Team_Work_Status_05_November_2026_rev2.docx',
    );
  });

  it('detects non-Latin characters per FR-20 / Q3', () => {
    assert.deepEqual(findUnsupportedLatinChars('Completed API setup — v1.0'), []);
    assert.deepEqual(findUnsupportedLatinChars('কাজ শেষ'), ['ক', 'া', 'জ', ' ', 'শ', 'ে', 'ষ'].filter((c) => c !== ' '));
  });

  it('renders empty follow-up table with "None" row (Q4) and individual Completed By cells (Q2)', async () => {
    const logoBytes = fs.existsSync(LOGO_PATH) ? fs.readFileSync(LOGO_PATH) : null;
    const model = buildDocumentModel({
      reportDate: '2026-11-05',
      preparedBy: 'Alex Rahman',
      logoBytes,
      entries: [
        {
          categoryName: 'Software Development',
          titleName: 'CGHQ Work Log',
          statusText: 'Initialized PostgreSQL schema',
          completedBy: 'Alice',
        },
        {
          categoryName: 'software development ',
          titleName: 'cghq work log',
          statusText: 'Built PDF renderer',
          completedBy: 'Bob',
        },
      ],
      followups: [],
    });

    assert.equal(model.mainRows.length, 2);
    assert.equal(model.mainRows[0]!.ser, '1');
    assert.equal(model.mainRows[0]!.groupMerge, 'restart');
    assert.equal(model.mainRows[0]!.completedBy, 'Alice');
    assert.equal(model.mainRows[1]!.ser, '');
    assert.equal(model.mainRows[1]!.groupMerge, 'continue');
    assert.equal(model.mainRows[1]!.completedBy, 'Bob');

    assert.equal(model.followupRows.length, 0);
    assert.equal(model.hasFollowups, false);

    const docxBuf = await renderDocx(model);
    const pdfBuf = await renderPdf(model);

    // Structural DOCX checks
    const zip = new AdmZip(docxBuf);
    const docXml = zip.readAsText('word/document.xml');
    const hdrXml = zip.readAsText('word/header1.xml');

    assert.ok(docXml.includes('w:w="16838"'), 'DOCX page width should be 16838 twips (A4 Landscape)');
    assert.ok(docXml.includes('w:h="11906"'), 'DOCX page height should be 11906 twips (A4 Landscape)');
    assert.ok(docXml.includes('05 November 2026'), 'Zero-padded date missing in DOCX');
    assert.ok(docXml.includes('Times New Roman'), 'Times New Roman font missing in DOCX');
    assert.ok(docXml.includes('w:vMerge'), 'Vertical merge missing in DOCX');
    assert.equal((docXml.match(/<w:tbl>/g) ?? []).length, 1, 'DOCX must omit follow-up table when empty');
    assert.ok(hdrXml.includes('Work Log Daily Report'), 'Repeating header title missing');

    // Structural PDF checks
    const pdf = await PDFDocument.load(pdfBuf);
    assert.equal(pdf.getPageCount(), 1);
    const size = pdf.getPage(0).getSize();
    assert.ok(Math.abs(size.width - 841.89) < 0.1, 'PDF width should be 841.89pt (A4 Landscape)');
    assert.ok(Math.abs(size.height - 595.28) < 0.1, 'PDF height should be 595.28pt (A4 Landscape)');
  });

  it('renders a multi-page report with long merged group spanning page breaks (Q5)', async () => {
    const logoBytes = fs.existsSync(LOGO_PATH) ? fs.readFileSync(LOGO_PATH) : null;
    const entries = Array.from({ length: 22 }, (_, i) => ({
      categoryName: 'Hospital Management System',
      titleName: 'Module Integration & Testing',
      statusText: `Completed integration test case #${i + 1} for patient intake, lab routing, and billing reconciliation across wards.`,
      completedBy: i % 2 === 0 ? 'Alice' : 'Bob',
    }));

    const model = buildDocumentModel({
      reportDate: '2026-11-12',
      preparedBy: 'Alex Rahman',
      logoBytes,
      entries,
      followups: [
        {
          categoryName: 'Deployment',
          titleName: 'Aiven MySQL',
          statusText: 'Verify SSL connection and backup schedule.',
          completedBy: 'As Previous',
        },
      ],
    });

    const [docxBuf, pdfBuf] = await Promise.all([renderDocx(model), renderPdf(model)]);
    assert.ok(docxBuf.length > 5000);

    const pdf = await PDFDocument.load(pdfBuf);
    assert.ok(pdf.getPageCount() >= 2, `Expected >= 2 pages, got ${pdf.getPageCount()}`);
  });

  it('keeps Goodwill visit. fixed on the last line for Physically Visit entries', () => {
    assert.equal(
      ensurePhysicallyVisitStatus('Personnel, Project Office.'),
      'Personnel, Project Office.\nGoodwill visit.',
    );
    assert.equal(
      ensurePhysicallyVisitStatus('Goodwill visit., Personnel, Project Office.'),
      'Personnel, Project Office.\nGoodwill visit.',
    );
    assert.equal(
      updateTextKeepingPhysicallyVisitLastLine(
        'Personnel\nGoodwill visit.',
        'Personnel\nGoodwill visit.Extra',
      ).value,
      'Personnel, Extra\nGoodwill visit.',
    );
    const model = buildDocumentModel({
      reportDate: '2026-12-10',
      preparedBy: 'Alice',
      entries: [
        {
          categoryName: 'Physically Visit',
          titleName: 'Department Visit for Use of CGRPMS and Any Other Reason',
          statusText: 'Engineering, Law office.',
          completedBy: 'Alice',
          numberingMode: 'plain',
        },
      ],
      followups: [],
    });
    assert.equal(model.mainRows[0]!.status, 'Engineering, Law office.\nGoodwill visit.');
  });

  it('keeps each person grouped chronologically by first entry time without interrupting others', () => {
    const makeEntry = (
      id: string,
      memberId: string | null,
      createdAt: string,
      userId: string | null = memberId ? `user-${memberId}` : null,
      label: string | null = null,
    ): EntryPersonIdentity => ({
      id,
      completedByMemberId: memberId,
      completedByLabel: label,
      createdByUserId: userId,
      createdAt,
    });

    const add = (
      group: EntryPersonIdentity[],
      allReport: EntryPersonIdentity[],
      entry: EntryPersonIdentity,
    ): EntryPersonIdentity[] => {
      const next = insertEntryInGroupedOrder(group, entry, allReport);
      allReport.push(entry);
      return next;
    };

    const allReportEntries: EntryPersonIdentity[] = [];
    let supportGroup: EntryPersonIdentity[] = [];

    // Mahmuda 1-3 -> Zahed 4-5 -> Mahmuda 6 -> Sadia 7 -> Zahed 8 -> Sadia 9
    supportGroup = add(supportGroup, allReportEntries, makeEntry('m1', 'mahmuda', '2026-12-14T09:00:00Z'));
    supportGroup = add(supportGroup, allReportEntries, makeEntry('m2', 'mahmuda', '2026-12-14T09:01:00Z'));
    supportGroup = add(supportGroup, allReportEntries, makeEntry('m3', 'mahmuda', '2026-12-14T09:02:00Z'));
    supportGroup = add(supportGroup, allReportEntries, makeEntry('z1', 'zahed', '2026-12-14T09:05:00Z'));
    supportGroup = add(supportGroup, allReportEntries, makeEntry('z2', 'zahed', '2026-12-14T09:06:00Z'));
    supportGroup = add(supportGroup, allReportEntries, makeEntry('m4', 'mahmuda', '2026-12-14T09:07:00Z'));
    supportGroup = add(supportGroup, allReportEntries, makeEntry('s1', 'sadia', '2026-12-14T09:08:00Z'));
    supportGroup = add(supportGroup, allReportEntries, makeEntry('z3', 'zahed', '2026-12-14T09:09:00Z'));
    supportGroup = add(supportGroup, allReportEntries, makeEntry('s2', 'sadia', '2026-12-14T09:10:00Z'));

    assert.deepEqual(
      supportGroup.map((e) => e.id),
      ['m1', 'm2', 'm3', 'm4', 'z1', 'z2', 'z3', 's1', 's2'],
    );

    // Cross-section ordering uses first entry time of the day across the whole report:
    // Sadia already started at 09:08; Rafiq starts in section 2 at 09:11; then Sadia enters section 2 at 09:15.
    let visitGroup: EntryPersonIdentity[] = [];
    visitGroup = add(visitGroup, allReportEntries, makeEntry('r1', 'rafiq', '2026-12-14T09:11:00Z'));
    visitGroup = add(visitGroup, allReportEntries, makeEntry('s3', 'sadia', '2026-12-14T09:15:00Z'));

    assert.deepEqual(
      visitGroup.map((e) => e.id),
      ['s3', 'r1'],
    );

    // Manual reordering within/across blocks is preserved when new entries arrive later.
    const manuallyReordered = [
      supportGroup[4]!, // z1
      supportGroup[5]!, // z2
      supportGroup[6]!, // z3
      supportGroup[1]!, // m2 (moved above m1 manually)
      supportGroup[0]!, // m1
      supportGroup[2]!, // m3
      supportGroup[3]!, // m4
      supportGroup[7]!, // s1
      supportGroup[8]!, // s2
    ];
    const afterManualAndNewM = insertEntryInGroupedOrder(
      manuallyReordered,
      makeEntry('m5', 'mahmuda', '2026-12-14T09:20:00Z'),
      allReportEntries,
    );
    assert.deepEqual(
      afterManualAndNewM.map((e) => e.id),
      ['z1', 'z2', 'z3', 'm2', 'm1', 'm3', 'm4', 'm5', 's1', 's2'],
    );

    // Real entries stay ahead of system-seeded null-author rows (e.g., Officer: Nil).
    const commSeeded: EntryPersonIdentity[] = [makeEntry('nil1', null, '2026-12-14T08:00:00Z', null)];
    const commWithEntry = insertEntryInGroupedOrder(
      commSeeded,
      makeEntry('m_comm', 'mahmuda', '2026-12-14T09:25:00Z'),
      allReportEntries,
    );
    assert.deepEqual(
      commWithEntry.map((e) => e.id),
      ['m_comm', 'nil1'],
    );
  });
});
