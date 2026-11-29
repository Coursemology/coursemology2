import { ReactNode } from 'react';

import { DEFAULT_TOAST_TIMEOUT_MS } from 'lib/components/wrappers/ToastProvider';

import toast from './toast';

type Updater = (message: ReactNode) => void;

export interface LoadingToast {
  update: Updater;
  success: Updater;
  error: Updater;
  /** Closes the toast without a message, e.g. when the work it reports is abandoned. */
  dismiss: () => void;
}

const loadingToast = (loadingMessage: string): LoadingToast => {
  const id = toast.loading(loadingMessage);

  return {
    update: (message) => toast.update(id, { render: message }),
    success: (message) =>
      toast.update(id, {
        type: 'success',
        isLoading: false,
        autoClose: DEFAULT_TOAST_TIMEOUT_MS,
        render: message,
        closeButton: true,
      }),
    error: (message) =>
      toast.update(id, {
        type: 'error',
        isLoading: false,
        autoClose: DEFAULT_TOAST_TIMEOUT_MS,
        render: message,
        closeButton: true,
      }),
    dismiss: () => toast.dismiss(id),
  };
};

export default loadingToast;
