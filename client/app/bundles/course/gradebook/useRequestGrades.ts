import { useEffect } from 'react';

import { FIELD_DEBOUNCE_DELAY_MS } from 'lib/constants/sharedConstants';

// Asks for the grades of `studentIds` once the list stops changing, so a search
// or quick paging doesn't send a request per change. The handler behind
// `onRequestGrades` skips students already loaded or on their way, so the list
// can simply be every student the table needs.
const useRequestGrades = (
  studentIds: number[],
  onRequestGrades: (studentIds: number[]) => void,
): void => {
  // Keyed on the ids, not the array, so a re-render with the same students
  // doesn't restart the timer.
  const key = studentIds.join(',');
  useEffect(() => {
    if (key === '') return undefined;
    const timer = setTimeout(
      () => onRequestGrades(key.split(',').map(Number)),
      FIELD_DEBOUNCE_DELAY_MS,
    );
    return () => clearTimeout(timer);
  }, [key, onRequestGrades]);
};

export default useRequestGrades;
