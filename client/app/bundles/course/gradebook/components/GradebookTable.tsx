import {
  cloneElement,
  forwardRef,
  memo,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { defineMessages } from 'react-intl';
import Check from '@mui/icons-material/Check';
import Close from '@mui/icons-material/Close';
import Edit from '@mui/icons-material/Edit';
import InfoOutlined from '@mui/icons-material/InfoOutlined';
import {
  Box,
  Checkbox,
  Chip,
  CircularProgress,
  IconButton,
  Paper,
  type SxProps,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TableSortLabel,
  TextField,
  type Theme,
  Tooltip,
} from '@mui/material';
import { lighten } from '@mui/material/styles';
import { flexRender, type Row } from '@tanstack/react-table';
import equal from 'fast-deep-equal';
import palette from 'theme/palette';

import Link from 'lib/components/core/Link';
import type {
  ColumnPickerRenderContext,
  ColumnTemplate,
} from 'lib/components/table/builder';
import MuiTablePagination from 'lib/components/table/MuiTableAdapter/MuiTablePagination';
import MuiTableToolbar from 'lib/components/table/MuiTableAdapter/MuiTableToolbar';
import useTanStackTableBuilder from 'lib/components/table/TanStackTableBuilder';
import {
  DEFAULT_MINI_TABLE_ROWS_PER_PAGE,
  DEFAULT_TABLE_ROWS_PER_PAGE,
} from 'lib/constants/sharedConstants';
import { getEditSubmissionURL } from 'lib/helpers/url-builders';
import { useAppDispatch } from 'lib/hooks/store';
import toast from 'lib/hooks/toast';
import useTranslation from 'lib/hooks/useTranslation';
import tableTranslations from 'lib/translations/table';

import { GAMIFICATION_COL_IDS, GRADEBOOK_ROWS_PER_PAGE } from '../constants';
import { setExternalGrade } from '../operations';
import type {
  AssessmentData,
  CategoryData,
  StudentData,
  SubmissionData,
  TabData,
} from '../types';
import useExportWithGrades, {
  exportedStudentIds,
} from '../useExportWithGrades';
import useRequestGrades from '../useRequestGrades';

import {
  buildAssessmentColumnId,
  parseAssessmentColumnId,
} from './buildAssessmentColumnIds';
import GradebookColumnTree from './GradebookColumnTree';
import UnloadedGrade from './UnloadedGrade';

const COL_WIDTHS = {
  name: 160,
  email: 250,
  externalId: 160,
  level: 80,
  totalXp: 120,
  assessment: 150,
} as const;

const CHECKBOX_WIDTH = 56;

// Faint blue wash that marks external-assessment columns. Kept very light (4% of
// info.main) so the band reads as a subtle tint, not a coloured header.
export const EXTERNAL_ASSESSMENT_BACKGROUND = lighten(palette.info.main, 0.96);

const getColWidth = (id: string): number =>
  COL_WIDTHS[id as keyof typeof COL_WIDTHS] ?? COL_WIDTHS.assessment;

// Internal assessment grades load a page of students at a time; external
// grades (negative ids) arrive with the page. Sorting or exporting such a column
// needs its grades for every student involved.
const isInternalAssessmentColumn = (columnId: string): boolean => {
  const assessmentId = parseAssessmentColumnId(columnId);
  return assessmentId !== null && assessmentId > 0;
};

// A saved sort on such a column isn't restored, so no visit starts by loading
// every student's grades.
const isSortRestorable = (columnId: string): boolean =>
  !isInternalAssessmentColumn(columnId);

const isLeftAligned = (id: string): boolean =>
  id === 'name' || id === 'email' || id === 'externalId';

// Resolves a column's stable key. TanStack columns identify by `id`, falling back
// to `of` for plain accessor columns; this single helper keeps that rule in one
// place instead of repeating the `??` across every column loop.
const colKey = <T extends object>(c: ColumnTemplate<T>): string =>
  c.id ?? (c.of as string);

// The two grey separator weights used across the table. `gridLine` is the hairline
// cell grid; `seamLine` is the heavier 1px edge that bounds the frozen header/column
// block (a full pixel survives sticky-scroll compositing where 0.5px can drop out).
const gridLine = (theme: Theme): string =>
  `0.5px solid ${theme.palette.grey[200]}`;
const seamLine = (theme: Theme): string =>
  `1px solid ${theme.palette.grey[200]}`;

const translations = defineMessages({
  searchStudents: {
    id: 'course.gradebook.GradebookIndex.searchStudents',
    defaultMessage: 'Search students',
  },
  exportButton: {
    id: 'course.gradebook.GradebookIndex.exportButton',
    defaultMessage: 'Export all rows',
  },
  exportRows: {
    id: 'course.gradebook.GradebookIndex.exportRows',
    defaultMessage: 'Export {count, plural, one {# row} other {# rows}}',
  },
  exportAllTooltip: {
    id: 'course.gradebook.GradebookIndex.exportAllTooltip',
    defaultMessage: 'No rows selected - all rows will be exported.',
  },
  selectColumns: {
    id: 'course.gradebook.GradebookIndex.selectColumns',
    defaultMessage: 'Select Columns',
  },
  dialogTitle: {
    id: 'course.gradebook.GradebookIndex.dialogTitle',
    defaultMessage: 'Select columns',
  },
  maxMarks: {
    id: 'course.gradebook.GradebookTable.maxMarks',
    defaultMessage: 'Max Marks',
  },
  noDataColumnsHint: {
    id: 'course.gradebook.GradebookTable.noDataColumnsHint',
    defaultMessage:
      'No grade columns selected - export will include student info only.',
  },
  noDataColumnsHintWithGamification: {
    id: 'course.gradebook.GradebookTable.noDataColumnsHintWithGamification',
    defaultMessage:
      'No grade or gamification columns selected - export will include student info only.',
  },
  externalBadge: {
    id: 'course.gradebook.GradebookTable.externalBadge',
    defaultMessage: 'External',
  },
  externalGradeAria: {
    id: 'course.gradebook.GradebookTable.externalGradeAria',
    defaultMessage: '{title} grade for {name}',
  },
  gradeSaveError: {
    id: 'course.gradebook.GradebookTable.gradeSaveError',
    defaultMessage:
      'Could not save the {title} grade for {name}. Please try again.',
  },
  gradeSaved: {
    id: 'course.gradebook.GradebookTable.gradeSaved',
    defaultMessage: 'Grade saved. {title} · {name}: {oldGrade} → {newGrade}',
  },
  gradeExceedsMax: {
    id: 'course.gradebook.GradebookTable.gradeExceedsMax',
    defaultMessage: 'This grade exceeds the maximum of {max}.',
  },
  gradeExceedsMaxWeighted: {
    id: 'course.gradebook.GradebookTable.gradeExceedsMaxWeighted',
    defaultMessage:
      'This grade exceeds the maximum of {max}; its contribution to the weighted total is capped at {max}.',
  },
  gradeBelowZero: {
    id: 'course.gradebook.GradebookTable.gradeBelowZero',
    defaultMessage: 'This grade is below 0.',
  },
  gradeBelowZeroWeighted: {
    id: 'course.gradebook.GradebookTable.gradeBelowZeroWeighted',
    defaultMessage:
      'This grade is below 0; it is floored to 0 in the weighted total.',
  },
  acceptEdit: {
    id: 'course.gradebook.GradebookTable.acceptEdit',
    defaultMessage: 'Accept',
  },
  revertEdit: {
    id: 'course.gradebook.GradebookTable.revertEdit',
    defaultMessage: 'Revert',
  },
});

const HeaderLabel = forwardRef<
  HTMLSpanElement,
  { text: string; onSingleLine: (fits: boolean) => void }
>(({ text, onSingleLine }, forwardedRef): JSX.Element => {
  const innerRef = useRef<HTMLSpanElement | null>(null);
  const [display, setDisplay] = useState(text);

  useLayoutEffect(() => {
    const el = innerRef.current;
    if (!el) return;

    const lh = parseFloat(getComputedStyle(el).lineHeight) || 20;
    const oneLineH = lh + 1;
    const twoLineH = lh * 2 + 1;

    el.textContent = text;

    if (el.scrollHeight <= oneLineH) {
      onSingleLine(true);
      setDisplay(text);
      return;
    }

    onSingleLine(false);

    if (el.scrollHeight <= twoLineH) {
      setDisplay(text);
      return;
    }

    let lo = 1;
    let hi = text.length;
    let best = `${text[0]}…`;
    while (lo <= hi) {
      const mid = Math.floor((lo + hi) / 2);
      const candidate = `${text.slice(0, mid)}…`;
      el.textContent = candidate;
      if (el.scrollHeight <= twoLineH) {
        best = candidate;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    // Ensure DOM reflects `best` before React reconciles — the loop's last
    // el.textContent assignment may be a too-long candidate, not `best`.
    el.textContent = best;
    setDisplay(best);
  }, [text, onSingleLine]);

  return (
    <span
      ref={(node) => {
        innerRef.current = node;
        if (typeof forwardedRef === 'function') forwardedRef(node);
        else if (forwardedRef) forwardedRef.current = node;
      }}
      style={{ display: 'block' }}
    >
      {display}
    </span>
  );
});
HeaderLabel.displayName = 'HeaderLabel';

const ExternalGradeCell = ({
  assessmentId,
  capAtMaximum,
  floorAtZero,
  maxGrade,
  studentId,
  studentName,
  title,
  value,
  weightedViewEnabled,
}: {
  assessmentId: number;
  capAtMaximum: boolean;
  floorAtZero: boolean;
  maxGrade: number;
  studentId: number;
  studentName: string;
  title: string;
  value: number | null | undefined;
  weightedViewEnabled: boolean;
}): JSX.Element => {
  const { t } = useTranslation();
  const dispatch = useAppDispatch();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  const [localValue, setLocalValue] = useState<number | null | undefined>(
    value,
  );
  const [saving, setSaving] = useState(false);
  const lastSyncedValue = useRef(value);

  // Sync from the incoming prop only when it genuinely changes (a server
  // correction or a background refresh), not on every editing toggle. Resyncing
  // on the commit-time editing→false transition would clobber the optimistic
  // value we just set with the still-stale prop, before the store round-trip
  // has caught up.
  useLayoutEffect(() => {
    if (value !== lastSyncedValue.current) {
      lastSyncedValue.current = value;
      if (!editing) setLocalValue(value);
    }
  }, [value, editing]);

  const commit = async (): Promise<void> => {
    setEditing(false);
    const trimmed = text.trim();
    const next = trimmed === '' ? null : Number(trimmed);
    if (trimmed !== '' && Number.isNaN(next)) return;
    if (next === (localValue ?? null)) return;
    const prev = localValue;
    setLocalValue(next);
    setSaving(true);
    try {
      await dispatch(setExternalGrade(assessmentId, studentId, next));
      // Persistent confirmation: external grades flow to exported finals, and the
      // optimistic update has already discarded the old value from the cell — this
      // toast is the only in-session record of what changed, so it must echo the
      // full mutation (who · which assessment · old → new) to catch a row/column
      // misclick and stay until the user dismisses it (no auto-dismiss).
      toast.success(
        t(translations.gradeSaved, {
          title,
          name: studentName,
          oldGrade: prev ?? '—',
          newGrade: next ?? '—',
        }),
        { autoClose: false },
      );
    } catch {
      setLocalValue(prev);
      toast.error(t(translations.gradeSaveError, { name: studentName, title }));
    } finally {
      setSaving(false);
    }
  };

  const cancel = (): void => setEditing(false);

  const exceedsMax =
    capAtMaximum && localValue != null && localValue > maxGrade;
  const belowZero = floorAtZero && localValue != null && localValue < 0;

  const exceedsMsg = weightedViewEnabled
    ? translations.gradeExceedsMaxWeighted
    : translations.gradeExceedsMax;
  const belowMsg = weightedViewEnabled
    ? translations.gradeBelowZeroWeighted
    : translations.gradeBelowZero;

  if (editing) {
    return (
      <span
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'flex-end',
          columnGap: 8,
          width: '100%',
          minWidth: 0,
          overflow: 'hidden',
        }}
      >
        <TextField
          autoFocus
          inputProps={{
            'aria-label': t(translations.externalGradeAria, {
              title,
              name: studentName,
            }),
            style: { textAlign: 'right' },
          }}
          onBlur={commit}
          onChange={(e) => {
            const next = e.target.value;
            if (next === '' || /^-?\d{0,3}(\.\d{0,2})?$/.test(next))
              setText(next);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit();
            if (e.key === 'Escape') cancel();
          }}
          size="small"
          sx={{
            width: 56,
            '& .MuiInputBase-root': {
              width: 56,
            },
          }}
          value={text}
          variant="standard"
        />
        {/* onMouseDown preventDefault keeps focus so the input's onBlur=commit
            does not fire before onClick — critical for Revert (a blur-commit
            would save the very edit we are discarding). */}
        <IconButton
          aria-label={t(translations.acceptEdit)}
          onClick={commit}
          onMouseDown={(e) => e.preventDefault()}
          size="small"
          sx={{ flexShrink: 0, p: 0.25 }}
        >
          <Check fontSize="small" />
        </IconButton>
        <IconButton
          aria-label={t(translations.revertEdit)}
          onClick={cancel}
          onMouseDown={(e) => e.preventDefault()}
          size="small"
          sx={{ flexShrink: 0, p: 0.25 }}
        >
          <Close fontSize="small" />
        </IconButton>
      </span>
    );
  }

  return (
    <Box
      aria-label={t(translations.externalGradeAria, {
        title,
        name: studentName,
      })}
      onClick={() => {
        setText(localValue == null ? '' : String(localValue));
        setEditing(true);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          setText(localValue == null ? '' : String(localValue));
          setEditing(true);
        }
      }}
      role="button"
      sx={{
        cursor: 'pointer',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'flex-end',
        gap: 1,
        width: '100%',
        height: '100%',
        '& .external-grade-cell-edit': {
          opacity: 0,
          transition: 'opacity 200ms ease-in-out',
        },
        '&:hover .external-grade-cell-edit, &:focus-visible .external-grade-cell-edit':
          {
            opacity: 0.5,
          },
        '& .external-grade-cell-value': {
          borderBottom: (theme) => `1px dashed ${theme.palette.divider}`,
          transition: 'border-bottom-style 200ms ease-in-out',
        },
        '&:hover .external-grade-cell-value': {
          borderBottomStyle: 'solid',
        },
      }}
      tabIndex={0}
    >
      <Edit
        className="external-grade-cell-edit"
        data-testid="edit-affordance"
        fontSize="small"
      />
      {exceedsMax && (
        <Tooltip title={t(exceedsMsg, { max: maxGrade })}>
          <InfoOutlined
            aria-label={t(exceedsMsg, { max: maxGrade })}
            color="warning"
            fontSize="small"
          />
        </Tooltip>
      )}
      {belowZero && (
        <Tooltip title={t(belowMsg)}>
          <InfoOutlined
            aria-label={t(belowMsg)}
            color="warning"
            fontSize="small"
          />
        </Tooltip>
      )}
      {saving && <CircularProgress size={12} />}
      <Box className="external-grade-cell-value">
        {localValue == null ? '—' : localValue}
      </Box>
    </Box>
  );
};

interface GradebookRow {
  studentId: number;
  name: string;
  email: string;
  externalId: string | null;
  level: number;
  totalXp: number;
  // False until this student's internal-assessment grades have loaded.
  gradesLoaded: boolean;
  // True when the request for this student's grades failed.
  gradesFailed: boolean;
  grades: Partial<Record<number, number | null>>;
  submissionIds: Partial<Record<number, number>>;
}

interface GradebookBodyRowProps {
  row: Row<GradebookRow>;
  className: string;
  selected: boolean;
  isFirst: boolean;
  // Changes whenever the visible columns or their definitions change.
  visibleColumnIds: ReadonlySet<string>;
  externalAssessmentColumnIds: ReadonlySet<string>;
}

// One body row. Memoised like the table library's MuiTableRow, so selecting a
// row, changing page or loading another page's grades re-renders only the rows
// that changed, not every cell on the page.
const GradebookBodyRow = memo(
  ({
    row,
    className,
    selected,
    isFirst,
    visibleColumnIds,
    externalAssessmentColumnIds,
  }: GradebookBodyRowProps): JSX.Element => (
    <TableRow className={className}>
      <TableCell
        sx={(theme) => ({
          position: 'sticky',
          left: 0,
          zIndex: 1,
          bgcolor: 'background.paper',
          width: CHECKBOX_WIDTH,
          minWidth: CHECKBOX_WIDTH,
          maxWidth: CHECKBOX_WIDTH,
          px: 0,
          textAlign: 'center',
          // Sticky cells composite on their own layer, so this cell's
          // `borderBottom` gets covered by the next row's opaque sticky
          // background (Blink) — dropping the separator. Draw it as the lower
          // row's `borderTop` instead; that border is owned by the row's own
          // layer and always paints. Row 0's top edge is already the header
          // cell's (higher z-index) bottom border.
          borderBottom: 'none',
          borderTop: isFirst ? undefined : gridLine(theme),
        })}
      >
        <Checkbox
          checked={selected}
          onChange={row.getToggleSelectedHandler()}
          size="small"
        />
      </TableCell>
      {row
        .getAllCells()
        .filter((cell) => visibleColumnIds.has(cell.column.id))
        .map((cell) => {
          const isExternalCol = externalAssessmentColumnIds.has(cell.column.id);
          // Sticky cover for the frozen `name` column, mirroring the checkbox
          // cell above. Declared as a directly-typed const so the callback is
          // contextually typed (a ternary in the `sx` prop would strip that
          // context).
          const nameCellSx: SxProps<Theme> = (theme) => ({
            position: 'sticky',
            left: CHECKBOX_WIDTH,
            zIndex: 1,
            bgcolor: 'background.paper',
            // Same sticky-layer cover as the checkbox column: draw the
            // separator as the lower row's `borderTop`, not a covered
            // `borderBottom`.
            borderBottom: 'none',
            borderTop: isFirst ? undefined : gridLine(theme),
            // Continue the frozen region's right edge down the data rows. `&&`
            // (0,2,0) beats the table's `& td` border rule (0,1,1).
            '&&': {
              borderRight: seamLine(theme),
            },
          });
          let cellSx: SxProps<Theme> | undefined;
          if (cell.column.id === 'name') cellSx = nameCellSx;
          else if (isExternalCol)
            // bgcolor is the faint external-column tint.
            cellSx = {
              bgcolor: EXTERNAL_ASSESSMENT_BACKGROUND,
            };
          return (
            <TableCell
              key={cell.id}
              align={isLeftAligned(cell.column.id) ? 'left' : 'right'}
              sx={cellSx}
            >
              {flexRender(cell.column.columnDef.cell, cell.getContext())}
            </TableCell>
          );
        })}
    </TableRow>
  ),
  // Rows are rebuilt whenever any student's grades change, so compare the
  // row's data by value; the row object itself may be new but equal.
  (prev, next) =>
    prev.selected === next.selected &&
    prev.isFirst === next.isFirst &&
    prev.className === next.className &&
    prev.visibleColumnIds === next.visibleColumnIds &&
    prev.externalAssessmentColumnIds === next.externalAssessmentColumnIds &&
    equal(prev.row.original, next.row.original),
);
GradebookBodyRow.displayName = 'GradebookBodyRow';

interface GradebookTableProps {
  categories: CategoryData[];
  tabs: TabData[];
  assessments: AssessmentData[];
  students: StudentData[];
  submissions: SubmissionData[];
  /** Students whose internal-assessment grades have loaded. */
  loadedStudentIds: ReadonlySet<number>;
  /** Students whose request for grades failed. */
  failedStudentIds: ReadonlySet<number>;
  /** Asks for these students' grades; loaded or pending ones are skipped. */
  onRequestGrades: (studentIds: number[]) => void;
  /** Loads these students' grades for an export, retrying earlier failures. */
  onLoadGradesForExport: (studentIds: number[]) => Promise<void>;
  courseTitle: string;
  courseId: number;
  gamificationEnabled: boolean;
  weightedViewEnabled: boolean;
  /** Optional action rendered in the toolbar, left of the column picker. */
  toolbarAction?: JSX.Element;
}

const GradebookTable = ({
  categories,
  tabs,
  assessments,
  students,
  submissions,
  loadedStudentIds,
  failedStudentIds,
  onRequestGrades,
  onLoadGradesForExport,
  courseTitle,
  courseId,
  gamificationEnabled,
  weightedViewEnabled,
  toolbarAction,
}: GradebookTableProps): JSX.Element => {
  const { t } = useTranslation();

  const submissionsByStudent = useMemo(() => {
    const map = new Map<number, Map<number, SubmissionData>>();
    submissions.forEach((s) => {
      let byAssessment = map.get(s.studentId);
      if (!byAssessment) {
        byAssessment = new Map<number, SubmissionData>();
        map.set(s.studentId, byAssessment);
      }
      byAssessment.set(s.assessmentId, s);
    });
    return map;
  }, [submissions]);

  const rows = useMemo<GradebookRow[]>(
    () =>
      students.map((student) => {
        const subs = submissionsByStudent.get(student.id);
        const grades: Partial<Record<number, number | null>> = {};
        const submissionIds: Partial<Record<number, number>> = {};
        assessments.forEach((a) => {
          const sub = subs?.get(a.id);
          if (sub != null) {
            grades[a.id] = sub.grade;
            submissionIds[a.id] = sub.submissionId;
          }
        });
        return {
          studentId: student.id,
          name: student.name,
          email: student.email,
          externalId: student.externalId,
          level: student.level,
          totalXp: student.totalXp,
          gradesLoaded: loadedStudentIds.has(student.id),
          gradesFailed: failedStudentIds.has(student.id),
          grades,
          submissionIds,
        };
      }),
    [
      students,
      assessments,
      submissionsByStudent,
      loadedStudentIds,
      failedStudentIds,
    ],
  );

  const columns = useMemo<ColumnTemplate<GradebookRow>[]>(() => {
    const cols: ColumnTemplate<GradebookRow>[] = [
      {
        id: 'name',
        title: t(tableTranslations.name),
        of: 'name',
        cell: (row) => row.name,
        csvDownloadable: true,
        searchable: true,
        sortable: true,
        searchProps: { getValue: (row) => row.name },
      },
      {
        id: 'email',
        title: t(tableTranslations.email),
        of: 'email',
        cell: (row) => row.email,
        csvDownloadable: true,
        searchable: true,
        sortable: true,
        // Hidden by default: an export identifier, not needed for reading grades.
        defaultVisible: false,
      },
    ];

    // The External ID column is always offered in the picker, but hidden by
    // default: like email, it's an export identifier, not needed for reading grades.
    cols.push({
      id: 'externalId',
      title: t(tableTranslations.externalId),
      of: 'externalId',
      cell: (row) => row.externalId ?? '',
      csvDownloadable: true,
      searchable: true,
      sortable: true,
      defaultVisible: false,
    });

    if (gamificationEnabled) {
      cols.push({
        id: 'level',
        title: t(tableTranslations.level),
        of: 'level',
        cell: (row) => row.level,
        csvDownloadable: true,
        sortable: true,
      });
      cols.push({
        id: 'totalXp',
        title: t(tableTranslations.totalXp),
        of: 'totalXp',
        cell: (row) => row.totalXp,
        csvDownloadable: true,
        sortable: true,
      });
    }

    assessments.forEach((asn) => {
      const colId = buildAssessmentColumnId(asn.id);
      cols.push({
        id: colId,
        title: asn.title,
        // null (ungraded) → undefined so sortUndefined: 'last' fires for both missing and ungraded rows
        accessorFn: (row) => row.grades[asn.id] ?? undefined,
        sortable: true,
        sortProps: {
          undefinedPriority: 'last',
          sort: (a, b) => {
            const aGrade = a.grades[asn.id];
            const bGrade = b.grades[asn.id];
            if (aGrade == null || bGrade == null) return 0;
            return aGrade - bGrade;
          },
        },
        cell: (row) => {
          if (asn.external) {
            return (
              <ExternalGradeCell
                assessmentId={asn.id}
                capAtMaximum={asn.capAtMaximum ?? false}
                floorAtZero={asn.floorAtZero ?? false}
                maxGrade={asn.maxGrade}
                studentId={row.studentId}
                studentName={row.name}
                title={asn.title}
                value={row.grades[asn.id]}
                weightedViewEnabled={weightedViewEnabled}
              />
            );
          }
          if (!row.gradesLoaded)
            return <UnloadedGrade failed={row.gradesFailed} />;
          const grade = row.grades[asn.id];
          if (grade === undefined) return '—';
          if (grade === null) return '';
          const submissionId = row.submissionIds[asn.id];
          if (submissionId != null)
            return (
              <Link to={getEditSubmissionURL(courseId, asn.id, submissionId)}>
                {grade}
              </Link>
            );
          return grade;
        },
        csvDownloadable: true,
        // Assessments are the reason you open the gradebook — shown by default.
        defaultVisible: true,
      });
    });
    return cols;
  }, [assessments, gamificationEnabled, t, weightedViewEnabled]);

  const assessmentMaxGrades = useMemo(
    () => new Map(assessments.map((a) => [a.id, a.maxGrade])),
    [assessments],
  );

  const dataColumnIds = useMemo(
    () => [
      ...assessments.map((a) => buildAssessmentColumnId(a.id)),
      ...GAMIFICATION_COL_IDS,
    ],
    [assessments],
  );

  const externalAssessmentColumnIds = useMemo(
    () =>
      new Set(
        assessments
          .filter((assessment) => assessment.external)
          .map((assessment) => buildAssessmentColumnId(assessment.id)),
      ),
    [assessments],
  );

  const columnPicker = useMemo(
    () => ({
      render: (context: ColumnPickerRenderContext): JSX.Element => (
        <GradebookColumnTree
          {...context}
          assessments={assessments}
          categories={categories}
          gamificationEnabled={gamificationEnabled}
          tabs={tabs}
        />
      ),
      locked: ['name'],
      triggerLabel: t(translations.selectColumns),
      triggerIconOnly: true,
      dialogTitle: t(translations.dialogTitle),
      getExtraHeaderRows: (colIds): string[][] => {
        const hasAssessments = colIds.some(
          (id) => parseAssessmentColumnId(id) !== null,
        );
        if (!hasAssessments) return [];
        return [
          colIds.map((id) => {
            if (id === 'name') return t(translations.maxMarks);
            const asnId = parseAssessmentColumnId(id);
            if (asnId !== null)
              return String(assessmentMaxGrades.get(asnId) ?? '');
            return '';
          }),
        ];
      },
      storageKey: `gradebook_columns_${courseId}`,
      dataColumnIds,
      noDataColumnsHint: gamificationEnabled
        ? t(translations.noDataColumnsHintWithGamification)
        : t(translations.noDataColumnsHint),
    }),
    [
      assessments,
      categories,
      gamificationEnabled,
      tabs,
      t,
      assessmentMaxGrades,
      courseId,
      dataColumnIds,
    ],
  );

  const { toolbar, body, pagination, header, handles } =
    useTanStackTableBuilder<GradebookRow>({
      data: rows,
      columns,
      getRowId: (row) => row.studentId.toString(),
      getRowEqualityData: (row) => row,
      indexing: { rowSelectable: true },
      pagination: {
        initialPageSize: GRADEBOOK_ROWS_PER_PAGE,
        rowsPerPage: [
          DEFAULT_MINI_TABLE_ROWS_PER_PAGE,
          25,
          GRADEBOOK_ROWS_PER_PAGE,
          DEFAULT_TABLE_ROWS_PER_PAGE,
        ],
        showAllRows: true,
      },
      search: { searchPlaceholder: t(translations.searchStudents) },
      sort: {
        initially: { by: 'name', order: 'asc' },
        enableRemoval: false,
        resetOnHide: true,
        restorable: isSortRestorable,
      },
      toolbar: { show: true, keepNative: true },
      csvDownload: {
        filename: `${courseTitle}_gradebook`,
        showDownloadButton: false,
      },
      columnPicker,
    });

  // Memoised: header labels re-measure their text whenever this changes, so a
  // new array on every render would re-measure every header on every click.
  const visibility = toolbar?.getColumnVisibility?.();
  const visibleCols = useMemo(
    () => columns.filter((c) => visibility?.[colKey(c)] ?? true),
    [columns, visibility],
  );
  const visibleColumnIds = useMemo(
    () => new Set(visibleCols.map((c) => colKey(c))),
    [visibleCols],
  );

  const sortByColId = new Map(
    (header?.headers ?? []).map(
      (h, i) => [h.id, header?.forEach(h, i).sorting] as const,
    ),
  );

  // The page on screen needs its students' grades. Sorting by an internal
  // assessment column needs everyone's, or it would rank only the loaded rows.
  const sortingNeedsAllGrades = [...sortByColId].some(
    ([id, sort]) => sort?.sorted && isInternalAssessmentColumn(id),
  );
  useRequestGrades(
    sortingNeedsAllGrades
      ? students.map((student) => student.id)
      : body.rows.map((row) => row.original.studentId),
    onRequestGrades,
  );

  const selectedCount = body.selectedCount ?? 0;

  const { exporting, startExport } = useExportWithGrades({
    exportCsv: toolbar?.onDirectExport,
    studentIds: exportedStudentIds(handles.getRowSelectionState(), students),
    needsGrades: visibleCols.some((c) => isInternalAssessmentColumn(colKey(c))),
    loadedStudentIds,
    failedStudentIds,
    onLoadGrades: onLoadGradesForExport,
  });

  const directExportLabel = useMemo((): string => {
    const isPartialSelection = selectedCount > 0 && selectedCount < rows.length;
    if (isPartialSelection)
      return t(translations.exportRows, { count: selectedCount });
    return t(translations.exportButton);
  }, [selectedCount, rows.length, t]);

  const toolbarWithLabel = toolbar
    ? {
        ...toolbar,
        buttons: toolbarAction
          ? [
              ...(toolbar.buttons ?? []),
              cloneElement(toolbarAction, { key: 'toolbar-action' }),
            ]
          : toolbar.buttons,
        onDirectExport:
          toolbar.onDirectExport && (async (): Promise<void> => startExport()),
        ...(toolbar.columnPicker && {
          columnPicker: {
            ...toolbar.columnPicker,
            directExportDisabled: exporting,
            directExportLabel,
            directExportTooltip:
              selectedCount === 0
                ? t(translations.exportAllTooltip)
                : undefined,
          },
        }),
      }
    : toolbar;

  const totalWidth = useMemo(
    () =>
      CHECKBOX_WIDTH +
      visibleCols.reduce((sum, c) => sum + getColWidth(colKey(c)), 0),
    [visibleCols],
  );

  const allRowsSelected = body.allFilteredSelected ?? false;
  const someRowsSelected = body.someFilteredSelected ?? false;
  const toggleAllRows = (): void => body.toggleAllFiltered?.();

  const hasVisibleAssessments = useMemo(
    () => visibleCols.some((c) => parseAssessmentColumnId(colKey(c)) !== null),
    [visibleCols],
  );

  const row1Ref = useRef<HTMLTableRowElement>(null);
  const [row2Top, setRow2Top] = useState(0);
  // Pin the Max Marks row's sticky offset to the header row's ACTUAL height.
  // That height is not stable at first paint: HeaderLabel wraps/truncates long
  // titles in its own layout effect (a later commit), and font load / column
  // widths / viewport changes shift it afterwards too. A one-shot measure goes
  // stale and opens a gap below the header through which the scrolling body
  // bleeds. Observe row1 and re-measure on every resize (mirrors
  // WeightedGradebookTable, which fixed the same seam).
  useLayoutEffect(() => {
    const row1 = row1Ref.current;
    if (!row1) return undefined;
    const measure = (): void => setRow2Top(row1.getBoundingClientRect().height);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(row1);
    return (): void => observer.disconnect();
  }, [visibleCols]);

  const headerFitsRef = useRef<Record<string, boolean>>({});
  const [headerFits, setHeaderFits] = useState<Record<string, boolean>>({});
  const onSingleLine = useCallback((id: string, fits: boolean): void => {
    if (headerFitsRef.current[id] !== fits) {
      headerFitsRef.current[id] = fits;
      setHeaderFits((prev) => ({ ...prev, [id]: fits }));
    }
  }, []);
  const singleLineCallbacks = useMemo(
    () =>
      new Map(
        visibleCols.map((c) => {
          const id = colKey(c);
          return [id, (f: boolean): void => onSingleLine(id, f)];
        }),
      ),
    [visibleCols, onSingleLine],
  );

  return (
    <div>
      <MuiTableToolbar {...toolbarWithLabel} />
      <div className="px-5">
        <Paper elevation={0} sx={{ width: 'fit-content', maxWidth: '100%' }}>
          {/* A bounded maxHeight is what makes `stickyHeader` actually stick:
            `overflowX: 'auto'` already promotes this container to a scroll
            container on both axes, so the sticky <thead> and the frozen
            checkbox/Name columns pin relative to THIS element. Without a height
            cap the container grows to fit every row and never scrolls
            internally, leaving the header no scroll range. */}
          <TableContainer
            sx={{ maxHeight: 'calc(100vh - 12rem)', overflowX: 'auto' }}
          >
            <Table
              size="small"
              stickyHeader
              style={{ width: totalWidth }}
              sx={(theme) => ({
                tableLayout: 'fixed',
                borderCollapse: 'separate',
                borderSpacing: 0,

                '& th, & td': {
                  boxSizing: 'border-box',
                  border: 0,

                  // Draws the cell grid without relying on collapsed borders.
                  borderBottom: gridLine(theme),
                },
              })}
            >
              <colgroup>
                <col style={{ width: CHECKBOX_WIDTH }} />
                {visibleCols.map((c) => {
                  const id = colKey(c);
                  return <col key={id} style={{ width: getColWidth(id) }} />;
                })}
              </colgroup>
              <TableHead>
                <TableRow ref={row1Ref}>
                  <TableCell
                    sx={(theme) => ({
                      top: 0,
                      zIndex: 3,
                      position: 'sticky',
                      left: 0,
                      bgcolor: 'background.default',
                      width: CHECKBOX_WIDTH,
                      minWidth: CHECKBOX_WIDTH,
                      maxWidth: CHECKBOX_WIDTH,
                      px: 0,
                      textAlign: 'center',
                      verticalAlign: 'middle',
                      // Solid 1px bottom seam under the frozen header columns. The
                      // table's 0.5px grid border (specificity 0,1,1) outranks a
                      // plain per-cell sx (0,1,0), so double the selector with `&&`
                      // (0,2,0) to win — and a full 1px survives sticky scroll
                      // compositing where 0.5px can drop and let the body show
                      // through the row1/row2 seam.
                      '&&': {
                        borderBottom: seamLine(theme),
                      },
                    })}
                  >
                    <Checkbox
                      checked={allRowsSelected}
                      indeterminate={someRowsSelected && !allRowsSelected}
                      onChange={toggleAllRows}
                      size="small"
                    />
                  </TableCell>
                  {visibleCols.map((c) => {
                    const id = colKey(c);
                    const label = typeof c.title === 'string' ? c.title : id;
                    const isLeft = isLeftAligned(id);
                    const fits = headerFits[id] ?? false;
                    const sort = sortByColId.get(id);
                    const isExternalCol = externalAssessmentColumnIds.has(id);
                    // Wrap a header label in the clickable sort control (or leave
                    // it bare when the column isn't sortable). `extraSx` lets the
                    // external variant flip the sort arrow to the label's left.
                    const withSort = (
                      inner: JSX.Element,
                      extraSx?: Record<string, unknown>,
                    ): JSX.Element =>
                      sort ? (
                        <TableSortLabel
                          active={sort.sorted}
                          direction={sort.direction || 'asc'}
                          onClick={sort.onClickSort}
                          sx={{
                            maxWidth: '100%',
                            '& .MuiTableSortLabel-icon': { flexShrink: 0 },
                            ...extraSx,
                          }}
                        >
                          {inner}
                        </TableSortLabel>
                      ) : (
                        inner
                      );
                    const sortedLabel = withSort(
                      <Tooltip title={label}>
                        <span>
                          <HeaderLabel
                            onSingleLine={singleLineCallbacks.get(id)!}
                            text={label}
                          />
                        </span>
                      </Tooltip>,
                    );
                    const externalSortedLabel = withSort(
                      <Tooltip title={label}>
                        <span
                          style={{
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                            display: 'block',
                          }}
                        >
                          {label}
                        </span>
                      </Tooltip>,
                      {
                        display: 'inline-flex',
                        flexDirection: 'row-reverse',
                        justifyContent: 'flex-start',
                      },
                    );
                    return (
                      <TableCell
                        key={id}
                        align={isLeft ? 'left' : 'right'}
                        sx={(theme) => ({
                          verticalAlign: isLeft || fits ? 'middle' : 'bottom',
                          ...(id === 'name' && {
                            position: 'sticky',
                            left: CHECKBOX_WIDTH,
                            zIndex: 3,
                            bgcolor: 'background.default',
                            // Right edge of the frozen region + matching 1px
                            // bottom seam. `&&` (0,2,0) is needed to beat the
                            // table's `& th` border rule (0,1,1).
                            '&&': {
                              borderRight: seamLine(theme),
                              borderBottom: seamLine(theme),
                            },
                          }),
                          // The header stays the neutral grey of every other
                          // column header. Tinting it here put a blue cell next to
                          // grey neighbours, which read as a coloured header; the
                          // "External" chip and the tinted body cells mark the
                          // column instead. Kept opaque so rows don't bleed through
                          // on sticky scroll.
                          ...(isExternalCol && {
                            bgcolor: 'grey.100',
                          }),
                        })}
                      >
                        {isExternalCol ? (
                          <span
                            style={{
                              display: 'flex',
                              flexDirection: 'column',
                              alignItems: 'flex-end',
                              gap: 4,
                              width: '100%',
                            }}
                          >
                            {externalSortedLabel}
                            <Chip
                              label={t(translations.externalBadge)}
                              size="small"
                              sx={{ height: 20 }}
                            />
                          </span>
                        ) : (
                          sortedLabel
                        )}
                      </TableCell>
                    );
                  })}
                </TableRow>
                {hasVisibleAssessments && (
                  <TableRow
                    sx={(theme) => ({
                      '& .MuiTableCell-stickyHeader': {
                        top: row2Top,
                      },
                      // Solid 1px bottom edge under the whole Max Marks row so the
                      // frozen columns read as a complete header block and the
                      // body never shows through on scroll. `& .MuiTableCell-root`
                      // (0,2,0) outranks the table's `& th` rule (0,1,1).
                      '& .MuiTableCell-root': {
                        borderTop: seamLine(theme),
                        borderBottom: seamLine(theme),
                      },
                    })}
                  >
                    <TableCell
                      sx={{
                        position: 'sticky',
                        left: 0,
                        zIndex: 3,
                        bgcolor: 'grey.100',
                        width: CHECKBOX_WIDTH,
                        minWidth: CHECKBOX_WIDTH,
                        maxWidth: CHECKBOX_WIDTH,
                        px: 0,
                        py: 0,
                      }}
                    />
                    {visibleCols.map((c) => {
                      const id = colKey(c);
                      const asnId = parseAssessmentColumnId(id);
                      let cellNode: React.ReactNode = '';
                      if (id === 'name') cellNode = t(translations.maxMarks);
                      else if (asnId !== null) {
                        const maxGrade = assessmentMaxGrades.get(asnId);
                        cellNode = maxGrade != null ? `/${maxGrade}` : '';
                      }
                      return (
                        <TableCell
                          key={id}
                          align={asnId !== null ? 'right' : 'left'}
                          sx={(theme) => ({
                            bgcolor: 'grey.100',
                            ...(id === 'name' && {
                              position: 'sticky',
                              left: CHECKBOX_WIDTH,
                              zIndex: 3,
                              // Continue the frozen region's right edge.
                              '&&': {
                                borderTop: seamLine(theme),
                                borderRight: seamLine(theme),
                              },
                            }),
                          })}
                        >
                          {cellNode}
                        </TableCell>
                      );
                    })}
                  </TableRow>
                )}
              </TableHead>
              <TableBody>
                {body.rows.map((row, idx) => {
                  const rowProps = body.forEachRow(row, idx);
                  return (
                    <GradebookBodyRow
                      key={rowProps.id}
                      className={rowProps.className ?? ''}
                      externalAssessmentColumnIds={externalAssessmentColumnIds}
                      isFirst={idx === 0}
                      row={row}
                      selected={row.getIsSelected()}
                      visibleColumnIds={visibleColumnIds}
                    />
                  );
                })}
              </TableBody>
            </Table>
          </TableContainer>
          {pagination && <MuiTablePagination {...pagination} />}
        </Paper>
      </div>
    </div>
  );
};

export default GradebookTable;
