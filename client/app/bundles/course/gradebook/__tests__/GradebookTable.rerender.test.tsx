import { ComponentProps } from 'react';
import userEvent from '@testing-library/user-event';
import { store as appStore } from 'store';
import { render, screen, within } from 'test-utils';

import ActualLink from 'lib/components/core/Link';

import GradebookTable from '../components/GradebookTable';

// Each graded cell renders a Link, so counting Link renders counts the grade
// cells React re-renders.
const mockLinkRender = jest.fn();
jest.mock('lib/components/core/Link', () => {
  const { default: Link } = jest.requireActual('lib/components/core/Link');
  return {
    __esModule: true,
    default: (props: ComponentProps<typeof ActualLink>): JSX.Element => {
      mockLinkRender();
      return <Link {...props} />;
    },
  };
});

jest.mock('lib/hooks/toast', () => ({
  __esModule: true,
  default: { error: jest.fn(), success: jest.fn() },
  loadingToast: jest.fn(),
}));

const USER_ID = 42;
const userState = {
  global: {
    ...appStore.getState().global,
    user: {
      ...appStore.getState().global.user,
      user: { id: USER_ID, name: '', imageUrl: '' },
    },
  },
};

const assessments = [100, 101, 102].map((id) => ({
  id,
  title: `Quiz ${id}`,
  tabId: 10,
  maxGrade: 10,
}));
const students = Array.from({ length: 20 }, (_, i) => ({
  id: i + 1,
  name: `Student ${String(i + 1).padStart(2, '0')}`,
  email: `s${i + 1}@example.com`,
  externalId: null,
  level: 1,
  totalXp: 0,
  levelContribution: null,
}));
const submissions = students.flatMap((student) =>
  assessments.map((assessment) => ({
    submissionId: student.id * 1000 + assessment.id,
    studentId: student.id,
    assessmentId: assessment.id,
    grade: 5,
  })),
);

it('re-renders only the selected row when a row is ticked', async () => {
  const user = userEvent.setup();
  render(
    <GradebookTable
      assessments={assessments}
      categories={[{ id: 1, title: 'Cat' }]}
      courseId={1}
      courseTitle="Course"
      failedStudentIds={new Set()}
      gamificationEnabled={false}
      loadedStudentIds={new Set(students.map((s) => s.id))}
      onLoadGradesForExport={jest.fn()}
      onRequestGrades={jest.fn()}
      students={students}
      submissions={submissions}
      tabs={[{ id: 10, title: 'Tab', categoryId: 1 }]}
      weightedViewEnabled={false}
    />,
    { state: userState },
  );
  const row = (await screen.findByText('Student 02')).closest('tr')!;
  mockLinkRender.mockClear();

  await user.click(within(row).getByRole('checkbox'));

  expect(within(row).getByRole('checkbox')).toBeChecked();
  // Student 02's three grade cells, not all 60 on the page.
  expect(mockLinkRender).toHaveBeenCalledTimes(assessments.length);
});
