import type { JSX } from 'react';
import { X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { SearchInput } from '@/components/ui/search-input';
import { Select } from '@/components/ui/select';
import type { DocumentExtractionStatus, DocumentStatus } from '../types';

export interface KnowledgeBaseFiltersProps {
  readonly search: string;
  readonly onSearchChange: (value: string) => void;
  readonly status: DocumentStatus | '';
  readonly onStatusChange: (value: DocumentStatus | '') => void;
  readonly extractionStatus: DocumentExtractionStatus | '';
  readonly onExtractionStatusChange: (value: DocumentExtractionStatus | '') => void;
  readonly isFiltered: boolean;
  readonly onReset: () => void;
  readonly disabled?: boolean;
}

/**
 * Filter bar for the document library. Every control maps 1:1 to a validated
 * `GET …/files` parameter (`search`, `status`, `extractionStatus`), so the
 * filtering happens on the server over the whole workspace — never over the
 * rows currently on screen.
 */
export function KnowledgeBaseFilters({
  search,
  onSearchChange,
  status,
  onStatusChange,
  extractionStatus,
  onExtractionStatusChange,
  isFiltered,
  onReset,
  disabled = false,
}: KnowledgeBaseFiltersProps): JSX.Element {
  return (
    <div className="flex flex-col gap-2 lg:flex-row lg:items-center">
      <SearchInput
        value={search}
        onChange={onSearchChange}
        label="Search documents by filename"
        placeholder="Search by filename…"
        disabled={disabled}
        className="min-w-0 flex-1"
      />

      <div className="flex flex-wrap items-center gap-2">
        <Select
          aria-label="Filter by processing status"
          value={status}
          disabled={disabled}
          onChange={(event) => {
            const value = event.target.value;
            onStatusChange(
              value === 'PENDING' || value === 'PROCESSING' || value === 'COMPLETED' || value === 'FAILED'
                ? value
                : '',
            );
          }}
          className="w-full sm:w-40"
        >
          <option value="">All processing states</option>
          <option value="PENDING">Pending</option>
          <option value="PROCESSING">Processing</option>
          <option value="COMPLETED">Completed</option>
          <option value="FAILED">Failed</option>
        </Select>

        <Select
          aria-label="Filter by text extraction status"
          value={extractionStatus}
          disabled={disabled}
          onChange={(event) => {
            const value = event.target.value;
            onExtractionStatusChange(
              value === 'PENDING' || value === 'COMPLETED' || value === 'SKIPPED' || value === 'FAILED'
                ? value
                : '',
            );
          }}
          className="w-full sm:w-48"
        >
          <option value="">All extraction states</option>
          <option value="PENDING">Text pending</option>
          <option value="COMPLETED">Text extracted</option>
          <option value="SKIPPED">No text extracted</option>
          <option value="FAILED">Text extraction failed</option>
        </Select>

        {isFiltered ? (
          <Button
            variant="ghost"
            size="sm"
            onClick={onReset}
            disabled={disabled}
            leftIcon={<X aria-hidden className="h-3.5 w-3.5" />}
          >
            Reset
          </Button>
        ) : null}
      </div>
    </div>
  );
}
