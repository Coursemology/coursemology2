import { ReactNode } from 'react';

export interface ColumnPickerRenderContext {
  isVisible: (columnId: string) => boolean;
  setVisible: (columnId: string, value: boolean) => void;
  setManyVisible: (columnIds: string[], value: boolean) => void;
}

interface ColumnPickerTemplate {
  /** Caller renders columns using the provided context helpers. */
  render: (context: ColumnPickerRenderContext) => ReactNode;

  /** Column ids that render disabled-checked. Forcibly kept visible on every commit. */
  locked?: string[];

  /** Toolbar trigger button text, default "Export…". Opens the picker dialog. */
  triggerLabel?: string;

  /** Render the trigger as an icon-only filter button (triggerLabel becomes its tooltip/aria-label). */
  triggerIconOnly?: boolean;

  /** Label for the direct-export button rendered next to the trigger in the toolbar. */
  directExportLabel?: string;

  /** Tooltip shown on the direct-export button. */
  directExportTooltip?: string;

  /** Disables the direct-export button, e.g. while an export is preparing. */
  directExportDisabled?: boolean;

  /** Modal title, default "Select columns". */
  dialogTitle?: string;

  /**
   * Called at CSV export time with the ordered visible column IDs.
   * Return one array per extra row to insert after the header row.
   */
  getExtraHeaderRows?: (columnIds: string[]) => string[][];

  /**
   * localStorage key for persisting column visibility across page loads.
   * When set, visibility is read from storage on mount and written on every change.
   */
  storageKey?: string;

  /**
   * Column ids that count as "data" columns (e.g. grade/gamification columns).
   * When provided and none of these ids are visible in the staged selection,
   * `noDataColumnsHint` is shown above the dialog actions.
   */
  dataColumnIds?: string[];

  /**
   * Hint shown above the dialog actions when no `dataColumnIds` are selected.
   * Has no effect if `dataColumnIds` is not provided.
   */
  noDataColumnsHint?: string;
}

export default ColumnPickerTemplate;
