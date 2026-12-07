import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { AttachmentList, type AttachmentView } from './attachment-list';

const PDF: AttachmentView = {
  id: 'attachment-1',
  filename: 'invoice.pdf',
  mediaType: 'application/pdf',
  sizeBytes: 2048,
};

const IMAGE: AttachmentView = {
  id: 'attachment-2',
  filename: 'screenshot.png',
  mediaType: 'image/png',
  sizeBytes: 512,
};

describe('AttachmentList', () => {
  it('renders filename, readable type and size for each attachment', () => {
    render(<AttachmentList attachments={[PDF, IMAGE]} onDownload={vi.fn()} />);

    expect(screen.getByText('invoice.pdf')).toBeInTheDocument();
    expect(screen.getByText('PDF · 2.0 KB')).toBeInTheDocument();
    expect(screen.getByText('screenshot.png')).toBeInTheDocument();
    expect(screen.getByText('PNG image · 512 B')).toBeInTheDocument();
  });

  it('renders nothing for an empty list', () => {
    const { container } = render(<AttachmentList attachments={[]} onDownload={vi.fn()} />);

    expect(container).toBeEmptyDOMElement();
  });

  it('requests the download for the chosen attachment', async () => {
    const onDownload = vi.fn().mockResolvedValue(undefined);
    render(<AttachmentList attachments={[PDF, IMAGE]} onDownload={onDownload} />);

    await userEvent.click(screen.getByRole('button', { name: 'Download screenshot.png' }));

    expect(onDownload).toHaveBeenCalledWith(IMAGE);
  });

  it('reports a failed download instead of pretending it succeeded', async () => {
    const onDownload = vi.fn().mockRejectedValue(new Error('boom'));
    render(<AttachmentList attachments={[PDF]} onDownload={onDownload} />);

    await userEvent.click(screen.getByRole('button', { name: 'Download invoice.pdf' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('invoice.pdf could not be downloaded');
    expect(screen.getByRole('button', { name: 'Download invoice.pdf' })).toBeEnabled();
  });
});
