import { create } from 'zustand';
import { customerNotificationService } from './customer-notification.service';

interface CustomerNotificationState {
  /** Null until the first successful read (or when the portal has no session). */
  unreadCount: number | null;
  /** Slug the current count belongs to — a stale response is discarded. */
  slug: string;
  /** Re-reads the count for the portal navigation badge. */
  refresh: (slug: string) => Promise<void>;
  /** Applies a count the notifications page already received. */
  setUnreadCount: (slug: string, value: number) => void;
  reset: () => void;
}

/**
 * Portal notification badge state.
 *
 * Deliberately tiny: the badge is the only cross-page notification state. It is
 * never derived from anything but a server response — there is no local
 * increment that could drift — and a failure leaves the previous value in place
 * rather than inventing a count.
 */
export const useCustomerNotificationStore = create<CustomerNotificationState>((set, get) => ({
  unreadCount: null,
  slug: '',

  refresh: async (slug) => {
    if (slug.length === 0) {
      set({ unreadCount: null, slug: '' });
      return;
    }
    try {
      const payload = await customerNotificationService.unreadCount(slug);
      if (get().slug === slug || get().slug === '') {
        set({ unreadCount: payload.unreadCount, slug });
      }
    } catch {
      // Keep the last known value; the badge must not invent or zero a count.
    }
  },

  setUnreadCount: (slug, value) => {
    set({ unreadCount: value, slug });
  },

  reset: () => {
    set({ unreadCount: null, slug: '' });
  },
}));
