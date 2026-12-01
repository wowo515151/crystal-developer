import React from 'react';
import { rowPaginationFeature, rowSortingFeature, tableFeatures, useTable, type ColumnDef } from '@tanstack/react-table';
import type { JsonRecord } from '../../../packages/contracts/generated/dtos.js';
import { cellText, isSelected, selectionFor, type LinkedSelection } from './scientific-view-data.ts';
const features = tableFeatures({ rowPaginationFeature, rowSortingFeature });
export interface ScientificRowsProps { readonly rows: readonly JsonRecord[]; readonly offset: number; readonly total: number; readonly columns?: readonly { field: string; label: string; unit?: string }[]; readonly selection?: LinkedSelection; readonly onSelect?: (selection: LinkedSelection) => void }
/** Host owns paging and any future whole-collection ordering; no visible-page sorting. */
export default function ScientificRows({ rows, offset, total, columns: declared, selection, onSelect }: ScientificRowsProps) {
  const fields = declared ?? [...new Set(rows.flatMap(row => Object.keys(row)))].slice(0, 32).map(field => ({ field, label: field, unit: undefined }));
  const columns: ColumnDef<typeof features, JsonRecord>[] = fields.map((column, index) => ({ id: 'field-' + index, accessorFn: row => row[column.field],
    header: column.label + (column.unit ? ' [' + column.unit + ']' : ''), cell: info => cellText(info.getValue()), enableSorting: false }));
  const table = useTable({ features, data: [...rows], columns, rowCount: total, manualPagination: true, manualSorting: true, enableSorting: false });
  const summary = `Immutable rows ${rows.length ? offset + 1 : 0}–${offset + rows.length} of ${total}. At most32 columns are displayed; exact JSON retains every field. Native order; sorting and filtering are unavailable.`;
  return <div><p className="scientific-table-summary">{summary}</p><div className="scientific-table-scroll" data-testid="scientific-table" role="region" tabIndex={0} aria-label="Scrollable immutable result table"><table style={{ minWidth: Math.max(560, (fields.length + 1) * 144) }}><caption className="scientific-table-caption">{summary}</caption>
    <thead>{table.getHeaderGroups().map(group => <tr key={group.id}><th scope="col">Linked selection</th>{group.headers.map(header => <th key={header.id} scope="col"><table.FlexRender header={header}/></th>)}</tr>)}</thead>
    <tbody>{table.getRowModel().rows.map((row, index) => <tr key={String(row.original.id ?? offset + index)} data-selected={isSelected(row.original, selection)}><td><button type="button" aria-label={'Select ' + String(row.original.id ?? 'row ' + (offset + index + 1))} title={String(row.original.id ?? 'row ' + (offset + index + 1))} aria-pressed={isSelected(row.original, selection)} onClick={() => onSelect?.(selectionFor(row.original))}>Select row {offset + index + 1}</button></td>{row.getAllCells().map(cell => <td key={cell.id}><table.FlexRender cell={cell}/></td>)}</tr>)}</tbody>
  </table>{!rows.length && <p>No rows in this retained result set.</p>}</div></div>;
}
