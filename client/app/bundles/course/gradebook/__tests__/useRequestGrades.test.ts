import { renderHook } from '@testing-library/react';

import { FIELD_DEBOUNCE_DELAY_MS } from 'lib/constants/sharedConstants';

import useRequestGrades from '../useRequestGrades';

describe('useRequestGrades', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  const renderRequests = (
    onRequestGrades: jest.Mock,
  ): ReturnType<typeof renderHook<void, { ids: number[] }>> =>
    renderHook(({ ids }) => useRequestGrades(ids, onRequestGrades), {
      initialProps: { ids: [1, 2] },
    });

  it('requests the first students at once', () => {
    const onRequestGrades = jest.fn();
    renderRequests(onRequestGrades);
    expect(onRequestGrades).toHaveBeenCalledWith([1, 2]);
  });

  it('waits for changes that closely follow a request, then requests only the settled list', () => {
    const onRequestGrades = jest.fn();
    const { rerender } = renderRequests(onRequestGrades);
    onRequestGrades.mockClear();

    rerender({ ids: [3] });
    rerender({ ids: [4] });
    jest.advanceTimersByTime(FIELD_DEBOUNCE_DELAY_MS - 1);
    expect(onRequestGrades).not.toHaveBeenCalled();

    jest.advanceTimersByTime(1);
    expect(onRequestGrades).toHaveBeenCalledTimes(1);
    expect(onRequestGrades).toHaveBeenCalledWith([4]);
  });

  it('requests at once again after a quiet spell', () => {
    const onRequestGrades = jest.fn();
    const { rerender } = renderRequests(onRequestGrades);
    onRequestGrades.mockClear();

    jest.advanceTimersByTime(FIELD_DEBOUNCE_DELAY_MS);
    rerender({ ids: [5] });
    expect(onRequestGrades).toHaveBeenCalledWith([5]);
  });

  it('does not request again when the students are unchanged', () => {
    const onRequestGrades = jest.fn();
    const { rerender } = renderRequests(onRequestGrades);
    rerender({ ids: [1, 2] });
    jest.advanceTimersByTime(FIELD_DEBOUNCE_DELAY_MS);
    expect(onRequestGrades).toHaveBeenCalledTimes(1);
  });

  it('drops a waiting request when the table unmounts', () => {
    const onRequestGrades = jest.fn();
    const { rerender, unmount } = renderRequests(onRequestGrades);
    rerender({ ids: [3] });
    unmount();
    jest.advanceTimersByTime(FIELD_DEBOUNCE_DELAY_MS);
    expect(onRequestGrades).toHaveBeenCalledTimes(1);
  });

  it('requests nothing for an empty list', () => {
    const onRequestGrades = jest.fn();
    renderHook(() => useRequestGrades([], onRequestGrades));
    jest.advanceTimersByTime(FIELD_DEBOUNCE_DELAY_MS);
    expect(onRequestGrades).not.toHaveBeenCalled();
  });
});
