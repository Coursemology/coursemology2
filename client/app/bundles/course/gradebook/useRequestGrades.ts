import { useEffect, useRef } from 'react';

import { FIELD_DEBOUNCE_DELAY_MS } from 'lib/constants/sharedConstants';

// Asks for the grades of `studentIds`. The first request, and any request after
// a quiet spell, goes out at once, so the first page's grades aren't held back
// after the page loads. Changes that follow a request closely wait for the list
// to stop changing, so a search or quick paging doesn't send a request per
// change. The handler behind `onRequestGrades` skips students already loaded or
// on their way, so the list can simply be every student the table needs.
const useRequestGrades = (
  studentIds: number[],
  onRequestGrades: (studentIds: number[]) => void,
): void => {
  // Keyed on the ids, not the array, so a re-render with the same students
  // doesn't restart the timer.
  const key = studentIds.join(',');
  const lastRequestAt = useRef(-Infinity);
  useEffect(() => {
    if (key === '') return undefined;
    const request = (): void => {
      lastRequestAt.current = Date.now();
      onRequestGrades(key.split(',').map(Number));
    };
    if (Date.now() - lastRequestAt.current >= FIELD_DEBOUNCE_DELAY_MS) {
      request();
      return undefined;
    }
    const timer = setTimeout(request, FIELD_DEBOUNCE_DELAY_MS);
    return (): void => clearTimeout(timer);
  }, [key, onRequestGrades]);
};

export default useRequestGrades;
