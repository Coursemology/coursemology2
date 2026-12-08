import { PaginationState } from '@tanstack/react-table';

import { Data } from './ColumnTemplate';

export interface PaginationTemplate {
  initialPageSize?: number;
  initialPageIndex?: number;
  onPaginationChange?: (
    newValue: PaginationState,
    oldValue: PaginationState,
  ) => void;
  rowsPerPage?: number[];
  showAllRows?: boolean;
  showAllRowsLabel?: string;
  showTotalPlus?: boolean;
}

interface SearchProps<D> {
  shouldInclude?: (datum: D, filterValue) => boolean;
}

export interface CsvDownloadTemplate {
  filename?: string;
  downloadButtonLabel?: string;
  showDownloadButton?: boolean;
}

export interface SearchTemplate<D extends Data> {
  searchPlaceholder?: string;
  searchProps?: SearchProps<D>;
  // Rows for which this returns true are never hidden by the search box (e.g. a totals row).
  // Every other row is matched as usual.
  alwaysInclude?: (datum: D) => boolean;
}

export interface IndexingTemplate<D extends Data> {
  rowSelectable?: boolean | ((datum: D) => boolean);
  indices?: boolean;
  // Hides the select-all checkbox in the row-selector column header while
  // keeping the per-row checkboxes. No effect unless `rowSelectable` is set.
  hideSelectAll?: boolean;
  // Rows for which this returns true start out selected. Read once, when the
  // table mounts, so render the table only once its data has loaded.
  initiallySelected?: (datum: D) => boolean;
  // Called with the IDs (from `getRowId`) of the selected rows whenever the
  // selection changes, and once on mount.
  onSelectionChange?: (selectedRowIds: string[]) => void;
}

export interface FilterTemplate {
  tooltipLabel?: string;
  clearFilterTooltipLabel?: string;
}

export interface ToolbarTemplate<D extends Data> {
  show?: boolean;
  activeToolbar?: (rows: D[]) => JSX.Element;
  keepNative?: boolean;
  buttons?: JSX.Element[];
}

export interface SortTemplate {
  initially?: { by: string; order: 'asc' | 'desc' };
  enableRemoval?: boolean;
  resetOnHide?: boolean;
  /**
   * Whether a sort on this column, saved from an earlier visit, is restored.
   * When it returns false, the table opens on `initially` instead. Restores
   * every saved sort when omitted. Pass a stable function.
   */
  restorable?: (columnId: string) => boolean;
}
