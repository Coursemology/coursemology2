import { fireEvent, render, screen, waitFor, within } from 'test-utils';

import { IndexingTemplate } from '../builder/featureTemplates';
import Table, { ColumnTemplate } from '..';

interface Row {
  key: string;
  name: string;
}

const rows: Row[] = [
  { key: 'a', name: 'Alpha' },
  { key: 'b', name: 'Bravo' },
  { key: 'c', name: 'Charlie' },
];

const columns: ColumnTemplate<Row>[] = [
  { of: 'name', title: 'Name', cell: (row) => row.name },
];

// TestApp loads locale messages asynchronously, so wait for the first row before asserting.
const renderTable = async (indexing: IndexingTemplate<Row>): Promise<void> => {
  render(
    <Table
      columns={columns}
      data={rows}
      getRowId={(row): string => row.key}
      indexing={indexing}
    />,
  );
  await screen.findByText('Alpha');
};

const checkboxOf = (name: string): HTMLElement =>
  within(screen.getByText(name).closest('tr')!).getByRole('checkbox');

describe('Table row selection', () => {
  it('starts with the rows that initiallySelected picks, and reports them', async () => {
    const onSelectionChange = jest.fn();
    await renderTable({
      rowSelectable: true,
      initiallySelected: (row) => row.key !== 'b',
      onSelectionChange,
    });

    expect(checkboxOf('Alpha')).toBeChecked();
    expect(checkboxOf('Bravo')).not.toBeChecked();
    expect(checkboxOf('Charlie')).toBeChecked();
    expect(onSelectionChange).toHaveBeenLastCalledWith(['a', 'c']);
  });

  it('does not start with rows selected that cannot be selected', async () => {
    await renderTable({
      rowSelectable: (row) => row.key !== 'a',
      initiallySelected: () => true,
    });

    expect(checkboxOf('Alpha')).not.toBeChecked();
    expect(checkboxOf('Bravo')).toBeChecked();
  });

  it('reports the selection whenever it changes', async () => {
    const onSelectionChange = jest.fn();
    await renderTable({
      rowSelectable: true,
      initiallySelected: () => true,
      onSelectionChange,
    });

    fireEvent.click(checkboxOf('Bravo'));

    await waitFor(() =>
      expect(onSelectionChange).toHaveBeenLastCalledWith(['a', 'c']),
    );
  });

  it('starts with nothing selected without initiallySelected', async () => {
    const onSelectionChange = jest.fn();
    await renderTable({ rowSelectable: true, onSelectionChange });

    expect(checkboxOf('Alpha')).not.toBeChecked();
    expect(onSelectionChange).toHaveBeenLastCalledWith([]);
  });
});
