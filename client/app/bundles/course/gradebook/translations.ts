import { defineMessages } from 'react-intl';

const translations = defineMessages({
  gradesFetchFailure: {
    id: 'course.gradebook.gradesFetchFailure',
    defaultMessage:
      "Failed to load some students' grades. Reload the page to try again.",
  },
  exportLoading: {
    id: 'course.gradebook.exportLoading',
    defaultMessage: 'Loading grades for the export…',
  },
  exportReady: {
    id: 'course.gradebook.exportReady',
    defaultMessage: 'Grades loaded. Downloading the file.',
  },
  exportFailure: {
    id: 'course.gradebook.exportFailure',
    defaultMessage:
      'Some grades failed to load, so nothing was downloaded. Try exporting again.',
  },
});

export default translations;
