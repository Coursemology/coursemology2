import { useEffect, useRef, useState } from 'react';

import { loadingToast } from 'lib/hooks/toast';
import type { LoadingToast } from 'lib/hooks/toast/loadingToast';
import useTranslation from 'lib/hooks/useTranslation';

import translations from './translations';

interface ExportWithGradesOptions {
  /** The table's CSV export. It reads the table as of the render it came from. */
  exportCsv?: () => Promise<void>;
  /** The students the export covers: the selected rows, or everyone. */
  studentIds: number[];
  /** Whether any exported column depends on internal grades. */
  needsGrades: boolean;
  loadedStudentIds: ReadonlySet<number>;
  failedStudentIds: ReadonlySet<number>;
  /** Loads these students' grades, including any whose earlier request failed. */
  onLoadGrades: (studentIds: number[]) => Promise<void>;
}

// The students an export covers, as the CSV does: the selected rows, or every
// student when none are selected.
export const exportedStudentIds = (
  rowSelection: Record<string, boolean>,
  students: { id: number }[],
): number[] => {
  const selected = Object.keys(rowSelection)
    .filter((id) => rowSelection[id])
    .map(Number);
  return selected.length > 0 ? selected : students.map((student) => student.id);
};

interface PendingExport {
  studentIds: number[];
  toast: LoadingToast;
  // Whether our request has settled. Until then, the students it asked for are
  // still pending, so neither outcome can be decided.
  settled: boolean;
}

// Exports the table only once every grade the file needs has loaded, so a CSV
// never has blank cells that would read as "no submission". Missing grades,
// including ones whose earlier request failed, load behind an in-progress
// toast; if any still fail, nothing is downloaded.
const useExportWithGrades = ({
  exportCsv,
  studentIds,
  needsGrades,
  loadedStudentIds,
  failedStudentIds,
  onLoadGrades,
}: ExportWithGradesOptions): {
  exporting: boolean;
  startExport: () => void;
} => {
  const { t } = useTranslation();
  const [pending, setPending] = useState<PendingExport | null>(null);

  const startExport = (): void => {
    if (pending || !exportCsv) return;

    const missing = studentIds.filter((id) => !loadedStudentIds.has(id));
    if (!needsGrades || missing.length === 0) {
      exportCsv();
      return;
    }

    setPending({
      studentIds,
      toast: loadingToast(t(translations.exportLoading)),
      settled: false,
    });
    const settle = (): void =>
      setPending((current) => current && { ...current, settled: true });
    onLoadGrades(missing).then(settle, settle);
  };

  // Decides in an effect, after the render that shows the newly loaded grades:
  // exporting straight after the request would read the table's old rows.
  useEffect(() => {
    if (!pending?.settled) return;

    if (pending.studentIds.every((id) => loadedStudentIds.has(id))) {
      pending.toast.success(t(translations.exportReady));
      setPending(null);
      exportCsv?.();
    } else if (pending.studentIds.some((id) => failedStudentIds.has(id))) {
      pending.toast.error(t(translations.exportFailure));
      setPending(null);
    }
    // Otherwise some students are still loading from another request; their
    // outcome re-runs this effect.
  }, [pending, loadedStudentIds, failedStudentIds, exportCsv, t]);

  // An export abandoned by unmounting (e.g. switching views) can't finish, so
  // its toast shouldn't keep spinning.
  const pendingRef = useRef(pending);
  pendingRef.current = pending;
  useEffect(() => (): void => pendingRef.current?.toast.dismiss(), []);

  return { exporting: pending !== null, startExport };
};

export default useExportWithGrades;
