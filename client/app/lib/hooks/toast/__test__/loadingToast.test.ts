import loadingToast from '../loadingToast';
import toast from '../toast';

jest.mock('../toast', () => ({
  __esModule: true,
  default: {
    loading: jest.fn(() => 'toast-id'),
    update: jest.fn(),
    dismiss: jest.fn(),
  },
}));

it('dismisses its own toast', () => {
  loadingToast('Loading').dismiss();
  expect(toast.dismiss).toHaveBeenCalledWith('toast-id');
});
