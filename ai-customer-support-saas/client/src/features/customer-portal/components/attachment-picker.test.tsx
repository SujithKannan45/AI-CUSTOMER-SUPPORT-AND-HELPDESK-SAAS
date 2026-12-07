import { useState, type JSX } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { mergeAttachmentSelection } from '../attachment-selection';
import { AttachmentPicker } from './attachment-picker';
import { ATTACHMENT_MAX_BYTES, ATTACHMENT_MAX_FILES } from '../types';

function makeFile(name: string, bytes = 8, type = 'application/pdf'): File {
  return new File([new Uint8Array(bytes)], name, { type });
}

function oversized(name = 'huge.pdf'): File {
  const file = makeFile(name);
  Object.defineProperty(file, 'size', { value: ATTACHMENT_MAX_BYTES + 1 });
  return file;
}

/** The picker is controlled; the harness supplies the state it edits. */
function Harness(): JSX.Element {
  const [files, setFiles] = useState<readonly File[]>([]);
  return (
    <div>
      <AttachmentPicker files={files} onChange={setFiles} />
      <p>{`selected:${files.length}`}</p>
    </div>
  );
}

describe('AttachmentPicker', () => {
  it('accepts a valid selection and shows its name and size', async () => {
    render(<Harness />);

    await userEvent.upload(screen.getByLabelText(/^Attachments/), makeFile('report.pdf', 2048));

    expect(screen.getByText('selected:1')).toBeInTheDocument();
    expect(screen.getByText('report.pdf')).toBeInTheDocument();
    expect(screen.getByText('2.0 KB')).toBeInTheDocument();
  });

  it('accepts several files at once', async () => {
    render(<Harness />);

    await userEvent.upload(screen.getByLabelText(/^Attachments/), [
      makeFile('a.pdf'),
      makeFile('b.png', 8, 'image/png'),
    ]);

    expect(screen.getByText('selected:2')).toBeInTheDocument();
    expect(screen.getByText('a.pdf')).toBeInTheDocument();
    expect(screen.getByText('b.png')).toBeInTheDocument();
  });

  it('rejects an unsupported file type and keeps the previous selection', () => {
    render(<Harness />);

    // `fireEvent.change` bypasses the input's `accept` filter (a real browser
    // already blocks this pick) so the client-side policy check is exercised.
    fireEvent.change(screen.getByLabelText(/^Attachments/), {
      target: { files: [makeFile('setup.exe', 8, 'application/octet-stream')] },
    });

    expect(screen.getByRole('alert')).toHaveTextContent('is not a supported type');
    expect(screen.getByText('selected:0')).toBeInTheDocument();
    expect(screen.queryByText('setup.exe')).not.toBeInTheDocument();
  });

  it('rejects a file that is too large', async () => {
    render(<Harness />);

    await userEvent.upload(screen.getByLabelText(/^Attachments/), oversized());

    expect(screen.getByRole('alert')).toHaveTextContent('larger than 10 MB');
    expect(screen.getByText('selected:0')).toBeInTheDocument();
  });

  it('rejects an empty file', async () => {
    render(<Harness />);

    await userEvent.upload(screen.getByLabelText(/^Attachments/), new File([], 'empty.pdf'));

    expect(screen.getByRole('alert')).toHaveTextContent('is empty');
    expect(screen.getByText('selected:0')).toBeInTheDocument();
  });

  it('removes a selected file before submit', async () => {
    render(<Harness />);

    await userEvent.upload(screen.getByLabelText(/^Attachments/), makeFile('report.pdf'));
    expect(screen.getByText('selected:1')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Remove report.pdf' }));

    expect(screen.getByText('selected:0')).toBeInTheDocument();
    expect(screen.queryByText('report.pdf')).not.toBeInTheDocument();
  });

  it('accepts a drag-and-drop selection', () => {
    render(<Harness />);

    fireEvent.drop(screen.getByRole('group', { name: 'Attachment drop zone' }), {
      dataTransfer: { files: [makeFile('dropped.csv', 16, 'text/csv')] },
    });

    expect(screen.getByText('selected:1')).toBeInTheDocument();
    expect(screen.getByText('dropped.csv')).toBeInTheDocument();
  });

  it('refuses more files than the policy allows', () => {
    const current = Array.from({ length: ATTACHMENT_MAX_FILES }, (_, index) => makeFile(`f${index}.pdf`));

    const result = mergeAttachmentSelection(current, [makeFile('one-too-many.pdf')]);

    expect(result.files).toBe(current);
    expect(result.error).toContain(`at most ${ATTACHMENT_MAX_FILES} files`);
  });

  it('ignores a duplicate of an already selected file', () => {
    const file = makeFile('report.pdf', 64);

    const result = mergeAttachmentSelection([file], [makeFile('report.pdf', 64)]);

    expect(result.error).toBeNull();
    expect(result.files).toHaveLength(1);
  });
});
