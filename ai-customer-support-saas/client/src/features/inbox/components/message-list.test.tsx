import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { makeMessage, TEST_MESSAGE_ID } from '@/test/fixtures';
import { MessageList } from './message-list';

const WORKSPACE_ID = '507f1f77bcf86cd799439012';

// Reduced-motion users get the same content: the component must not hide or
// delay anything behind an animation.
vi.mock('framer-motion', async () => {
  const actual = await vi.importActual<object>('framer-motion');
  return { ...actual, useReducedMotion: () => true };
});

describe('MessageList', () => {
  it('renders sender, time and body as text', () => {
    render(
      <MessageList
        workspaceId={WORKSPACE_ID}
        messages={[makeMessage()]}
        currentUserId={null}
        hasEarlier={false}
        loadingEarlier={false}
        onLoadEarlier={() => undefined}
      />,
    );

    expect(screen.getByText('Agent #439031')).toBeInTheDocument();
    expect(screen.getByText('Thanks for reaching out — checking the invoice now.')).toBeInTheDocument();
    expect(screen.getByText(/Sep 5, 2026/)).toBeInTheDocument();
  });

  it('labels the signed-in agent as You', () => {
    render(
      <MessageList
        workspaceId={WORKSPACE_ID}
        messages={[makeMessage({ senderId: 'user-1' })]}
        currentUserId="user-1"
        hasEarlier={false}
        loadingEarlier={false}
        onLoadEarlier={() => undefined}
      />,
    );

    expect(screen.getByText('You')).toBeInTheDocument();
  });

  it('marks internal notes as staff-only', () => {
    render(
      <MessageList
        workspaceId={WORKSPACE_ID}
        messages={[
          makeMessage({
            id: TEST_MESSAGE_ID,
            visibility: 'INTERNAL',
            body: 'Finance confirmed the refund reference.',
          }),
        ]}
        currentUserId={null}
        hasEarlier={false}
        loadingEarlier={false}
        onLoadEarlier={() => undefined}
      />,
    );

    expect(screen.getAllByText('Internal note · staff only').length).toBeGreaterThan(0);
    expect(screen.getByLabelText(/Internal note from Agent/)).toBeInTheDocument();
  });

  it('renders a customer attachment with a download action and no storage key', () => {
    render(
      <MessageList
        workspaceId={WORKSPACE_ID}
        messages={[
          makeMessage({
            senderType: 'CUSTOMER',
            attachments: [
              {
                id: 'attachment-1',
                filename: 'invoice.pdf',
                mediaType: 'application/pdf',
                sizeBytes: 2048,
                createdAt: '2026-09-05T10:10:00.000Z',
              },
            ],
          }),
        ]}
        currentUserId={null}
        hasEarlier={false}
        loadingEarlier={false}
        onLoadEarlier={() => undefined}
      />,
    );

    expect(screen.getByText('invoice.pdf')).toBeInTheDocument();
    expect(screen.getByText('PDF · 2.0 KB')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Download invoice.pdf' })).toBeInTheDocument();
    // Only safe metadata reaches the DOM — never a provider path or key.
    expect(screen.queryByText(/workspaces\/|files\//)).toBeNull();
  });

  it('offers the earlier page only when the server reports one', () => {
    const { rerender } = render(
      <MessageList
        workspaceId={WORKSPACE_ID}
        messages={[makeMessage()]}
        currentUserId={null}
        hasEarlier
        loadingEarlier={false}
        onLoadEarlier={() => undefined}
      />,
    );
    expect(screen.getByRole('button', { name: 'Load earlier messages' })).toBeInTheDocument();

    rerender(
      <MessageList
        workspaceId={WORKSPACE_ID}
        messages={[makeMessage()]}
        currentUserId={null}
        hasEarlier={false}
        loadingEarlier={false}
        onLoadEarlier={() => undefined}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Load earlier messages' })).toBeNull();
  });

  it('shows an empty state for a conversation with no messages', () => {
    render(
      <MessageList
        workspaceId={WORKSPACE_ID}
        messages={[]}
        currentUserId={null}
        hasEarlier={false}
        loadingEarlier={false}
        onLoadEarlier={() => undefined}
      />,
    );

    expect(screen.getByText('No messages yet')).toBeInTheDocument();
  });
});
