import { useLocation } from 'react-router-dom';
import { fireEvent, render, screen, waitFor, within } from 'test-utils';

import toast from 'lib/hooks/toast';

import fetchGradebook, { fetchStudentGrades } from '../operations';
import GradebookIndex from '../pages/GradebookIndex';

// TestApp mounts a MemoryRouter, whose location lives in memory and never
// touches window.location. This spy surfaces the router's current search
// string into the DOM so tests can assert on URL changes.
const LocationSearch = (): JSX.Element => (
  <div data-testid="location-search">{useLocation().search}</div>
);

jest.mock('../../container/CourseLoader', () => ({
  useCourseContext: (): { courseTitle: string; id: number } => ({
    courseTitle: 'Test Course',
    id: 1,
  }),
}));

jest.mock('lib/hooks/toast', () => ({
  __esModule: true,
  default: { error: jest.fn(), success: jest.fn() },
  loadingToast: jest.fn(() => ({
    update: jest.fn(),
    success: jest.fn(),
    error: jest.fn(),
    dismiss: jest.fn(),
  })),
}));

jest.mock('../operations', () => ({
  __esModule: true,
  default: jest.fn(() => (): Promise<void> => Promise.resolve()),
  fetchStudentGrades: jest.fn(() => (): Promise<void> => Promise.resolve()),
}));

const mockFetchGradebook = fetchGradebook as jest.Mock;
const mockFetchStudentGrades = fetchStudentGrades as jest.Mock;

const WEIGHTED_TABLE_TESTID = 'gradebook-weighted-table';

const emptyState = {
  gradebook: {
    categories: [],
    tabs: [],
    assessments: [],
    students: [],
    externalGrades: [],
    gradesByStudent: {},
    pendingStudentIds: {},
    failedStudentIds: {},
    gamificationEnabled: false,
    weightedViewEnabled: false,
    canManageWeights: false,
    courseMaxLevel: 0,
    capTotal: false,
    usingDefaultWeights: false,
    levelContribution: {
      enabled: false,
      formula: '',
      weight: 0,
      show: false,
      clamp: true,
    },
  },
};

const noStudentsState = {
  gradebook: {
    categories: [{ id: 1, title: 'Cat A' }],
    tabs: [{ id: 10, title: 'Tab 1', categoryId: 1 }],
    assessments: [{ id: 100, title: 'Quiz 1', tabId: 10, maxGrade: 10 }],
    students: [],
    externalGrades: [],
    gradesByStudent: {},
    pendingStudentIds: {},
    failedStudentIds: {},
    gamificationEnabled: false,
    weightedViewEnabled: false,
    canManageWeights: false,
    courseMaxLevel: 0,
    capTotal: false,
    usingDefaultWeights: false,
    levelContribution: {
      enabled: false,
      formula: '',
      weight: 0,
      show: false,
      clamp: true,
    },
  },
};

const populatedState = {
  gradebook: {
    categories: [{ id: 1, title: 'Cat A' }],
    tabs: [{ id: 10, title: 'Tab 1', categoryId: 1 }],
    assessments: [{ id: 100, title: 'Quiz 1', tabId: 10, maxGrade: 10 }],
    students: [
      {
        id: 1,
        name: 'Alice',
        email: 'alice@example.com',
        externalId: null,
        level: 3,
        totalXp: 150,
        levelContribution: null,
      },
    ],
    externalGrades: [],
    gradesByStudent: {
      1: [{ studentId: 1, assessmentId: 100, submissionId: 1000, grade: 8 }],
    },
    pendingStudentIds: {},
    failedStudentIds: {},
    gamificationEnabled: false,
    weightedViewEnabled: false,
    canManageWeights: false,
    courseMaxLevel: 0,
    capTotal: false,
    usingDefaultWeights: false,
    levelContribution: {
      enabled: false,
      formula: '',
      weight: 0,
      show: false,
      clamp: true,
    },
  },
};

const studentsNoAssessmentsState = {
  gradebook: {
    ...populatedState.gradebook,
    categories: [],
    tabs: [],
    assessments: [],
    externalGrades: [],
    gradesByStudent: { 1: [] },
  },
};

const populatedStateWithGamification = {
  gradebook: {
    ...populatedState.gradebook,
    gamificationEnabled: true,
  },
};

const populatedStateWithWeightedView = {
  gradebook: {
    ...populatedState.gradebook,
    weightedViewEnabled: true,
    canManageWeights: false,
  },
};

const populatedStateWithWeightedViewAndGamification = {
  gradebook: {
    ...populatedState.gradebook,
    weightedViewEnabled: true,
    gamificationEnabled: true,
    canManageWeights: false,
  },
};

const populatedStateManagerWeightedOff = {
  gradebook: {
    ...populatedState.gradebook,
    weightedViewEnabled: false,
    canManageWeights: true,
  },
};

const populatedStateManagerWeightedOn = {
  gradebook: {
    ...populatedState.gradebook,
    weightedViewEnabled: true,
    canManageWeights: true,
  },
};

const populatedStateExternalInRange = {
  gradebook: {
    ...populatedState.gradebook,
    assessments: [
      {
        id: 200,
        title: 'External Midterm',
        tabId: 10,
        maxGrade: 100,
        external: true,
        capAtMaximum: true,
        floorAtZero: true,
      },
    ],
    externalGrades: [
      { studentId: 1, assessmentId: 200, submissionId: 200, grade: 90 }, // within [0,100]
    ],
    gradesByStudent: { 1: [] },
  },
};

const populatedStateWithOutOfRangeGrade = {
  gradebook: {
    ...populatedState.gradebook,
    assessments: [
      { id: 100, title: 'Quiz 1', tabId: 10, maxGrade: 10 },
      {
        id: 200,
        title: 'External Midterm',
        tabId: 10,
        maxGrade: 100,
        external: true,
        capAtMaximum: true,
        floorAtZero: true,
      },
    ],
    externalGrades: [
      { studentId: 1, assessmentId: 200, submissionId: 200, grade: 110 }, // above max, capped
    ],
    gradesByStudent: {
      1: [{ studentId: 1, assessmentId: 100, submissionId: 1000, grade: 8 }],
    },
  },
};

const populatedStateWithOutOfRangeGradeWeighted = {
  gradebook: {
    ...populatedStateWithOutOfRangeGrade.gradebook,
    weightedViewEnabled: true,
  },
};

beforeEach(() => {
  jest.clearAllMocks();
  mockFetchGradebook.mockReturnValue((): Promise<void> => Promise.resolve());
  mockFetchStudentGrades.mockReturnValue(
    (): Promise<void> => Promise.resolve(),
  );
});

// Student 1 is listed, but their internal grades haven't loaded.
const gradesPendingState = {
  gradebook: { ...populatedState.gradebook, gradesByStudent: {} },
};

describe('GradebookIndex', () => {
  it('shows loading indicator initially', () => {
    render(<GradebookIndex />, { state: emptyState });
    expect(screen.getByRole('progressbar')).toBeInTheDocument();
  });

  it('shows the gradebook table after data loads', async () => {
    render(<GradebookIndex />, { state: populatedState });
    expect(
      await screen.findByRole('button', { name: /export/i }),
    ).toBeInTheDocument();
  });

  it('shows the page title', async () => {
    render(<GradebookIndex />, { state: populatedState });
    expect(await screen.findByText('Gradebook')).toBeInTheDocument();
  });

  it('shows the grade-link hint in the all-assessments view', async () => {
    render(<GradebookIndex />, { state: populatedState });
    expect(
      await screen.findByText(
        /Click any grade to open that submission and adjust the marks/i,
      ),
    ).toBeInTheDocument();
  });

  it('hides the grade-link hint in the weighted-total view', async () => {
    render(<GradebookIndex />, { state: populatedStateWithWeightedView });
    const byWeightButton = await screen.findByText(/weighted total/i);
    fireEvent.click(byWeightButton);
    await screen.findByTestId(WEIGHTED_TABLE_TESTID);
    expect(
      screen.queryByText(
        /Click any grade to open that submission and adjust the marks/i,
      ),
    ).not.toBeInTheDocument();
  });

  it('shows empty students message and renders no gradebook table when there are no students', async () => {
    render(<GradebookIndex />, { state: emptyState });
    expect(
      await screen.findByText('No students enrolled yet'),
    ).toBeInTheDocument();
    expect(screen.queryByTestId(WEIGHTED_TABLE_TESTID)).not.toBeInTheDocument();
  });

  it('renders the gradebook table when there are students but no assessments', async () => {
    render(<GradebookIndex />, { state: studentsNoAssessmentsState });
    expect(
      await screen.findByRole('button', { name: /export/i }),
    ).toBeInTheDocument();
    expect(screen.getByText('Alice')).toBeInTheDocument();
    expect(
      screen.queryByText('No students enrolled yet'),
    ).not.toBeInTheDocument();
  });

  it('shows error toast when fetch fails', async () => {
    mockFetchGradebook.mockReturnValueOnce(
      (): Promise<never> => Promise.reject(new Error('Network error')),
    );
    render(<GradebookIndex />, { state: emptyState });
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
  });

  it("lists students straight away and asks for the shown students' grades", async () => {
    render(<GradebookIndex />, { state: gradesPendingState });
    expect(await screen.findByText('Alice')).toBeInTheDocument();
    // Alice's Quiz 1 grade is still loading.
    expect(screen.getByRole('progressbar')).toBeInTheDocument();
    await waitFor(() =>
      expect(mockFetchStudentGrades).toHaveBeenCalledWith([1]),
    );
  });

  it('loads the missing grades for an export, retrying earlier failures', async () => {
    render(<GradebookIndex />, { state: gradesPendingState });
    fireEvent.click(await screen.findByRole('button', { name: /export/i }));
    expect(mockFetchStudentGrades).toHaveBeenCalledWith([1], {
      retryFailed: true,
    });
  });

  it('shows an error toast when grades fail to load', async () => {
    mockFetchStudentGrades.mockReturnValue(
      (): Promise<never> => Promise.reject(new Error('Network error')),
    );
    render(<GradebookIndex />, { state: gradesPendingState });
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "Failed to load some students' grades. Reload the page to try again.",
      ),
    );
  });

  it('shows grade-only hint in column picker when gamification is disabled and no data cols selected', async () => {
    render(<GradebookIndex />, { state: populatedState });
    fireEvent.click(await screen.findByRole('button', { name: /columns/i }));
    // Assessments are shown by default; deselect the Grades group to reach the
    // "no data columns" state that triggers the hint.
    fireEvent.click(await screen.findByRole('checkbox', { name: /grades/i }));
    expect(
      await screen.findByText(
        'No grade columns selected - export will include student info only.',
      ),
    ).toBeInTheDocument();
  });

  it('shows grade-and-gamification hint in column picker when no data cols are selected and gamification is enabled', async () => {
    render(<GradebookIndex />, { state: populatedStateWithGamification });
    fireEvent.click(await screen.findByRole('button', { name: /columns/i }));
    // Both gamification and assessment columns are shown by default; deselect
    // both groups to reach the "no data columns" state that triggers the hint.
    fireEvent.click(
      await screen.findByRole('checkbox', { name: /gamification/i }),
    );
    fireEvent.click(await screen.findByRole('checkbox', { name: /grades/i }));
    expect(
      await screen.findByText(
        'No grade or gamification columns selected - export will include student info only.',
      ),
    ).toBeInTheDocument();
  });

  it('does not render view toggle when weightedViewEnabled is false', async () => {
    render(<GradebookIndex />, { state: populatedState });
    // Wait for loading to finish
    await screen.findByRole('button', { name: /export/i });
    expect(screen.queryByText(/weighted total/i)).not.toBeInTheDocument();
  });

  it('renders view toggle when weightedViewEnabled is true', async () => {
    render(<GradebookIndex />, { state: populatedStateWithWeightedView });
    expect(await screen.findByText(/all assessments/i)).toBeInTheDocument();
    expect(await screen.findByText(/weighted total/i)).toBeInTheDocument();
  });

  it('switches to Weighted total view on toggle click and reflects it in the URL', async () => {
    render(
      <>
        <GradebookIndex />
        <LocationSearch />
      </>,
      { state: populatedStateWithWeightedView },
    );
    const byWeightButton = await screen.findByText(/weighted total/i);
    fireEvent.click(byWeightButton);
    expect(
      await screen.findByTestId(WEIGHTED_TABLE_TESTID),
    ).toBeInTheDocument();
    expect(screen.getByTestId('location-search')).toHaveTextContent(
      'view=weighted',
    );

    fireEvent.click(await screen.findByText(/all assessments/i));
    await waitFor(() =>
      expect(screen.getByTestId('location-search')).not.toHaveTextContent(
        'view=weighted',
      ),
    );
  });

  it('starts in Weighted total view when the URL requests it', async () => {
    render(<GradebookIndex />, {
      state: populatedStateWithWeightedView,
      at: ['/?view=weighted'],
    });
    expect(
      await screen.findByTestId(WEIGHTED_TABLE_TESTID),
    ).toBeInTheDocument();
  });

  it('weighted view does not expose gamification columns in picker', async () => {
    render(<GradebookIndex />, {
      state: populatedStateWithWeightedViewAndGamification,
    });
    const byWeightButton = await screen.findByText(/weighted total/i);
    fireEvent.click(byWeightButton);
    await screen.findByTestId(WEIGHTED_TABLE_TESTID);
    fireEvent.click(await screen.findByRole('button', { name: /columns/i }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByText('Level')).not.toBeInTheDocument();
    expect(within(dialog).queryByText('Total XP')).not.toBeInTheDocument();
  });

  it('shows the settings gear and import button, and drops the old manage button', async () => {
    render(<GradebookIndex />, { state: populatedStateManagerWeightedOff });
    expect(
      await screen.findByRole('button', { name: /gradebook settings/i }),
    ).toBeVisible();
    expect(
      screen.getByRole('button', { name: /import csv/i }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Manage external assessments' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Import external assessments' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Add external assessment' }),
    ).not.toBeInTheDocument();
  });

  it('shows the settings gear in the weighted-total view for managers', async () => {
    render(<GradebookIndex />, { state: populatedStateManagerWeightedOn });
    const byWeightButton = await screen.findByText(/weighted total/i);
    fireEvent.click(byWeightButton);
    await screen.findByTestId(WEIGHTED_TABLE_TESTID);
    expect(
      screen.getByRole('button', { name: /gradebook settings/i }),
    ).toBeVisible();
  });

  it('does not show the settings gear to staff who cannot manage weights', async () => {
    render(<GradebookIndex />, { state: populatedState });
    await screen.findByRole('button', { name: /export/i }); // wait for load
    expect(
      screen.queryByRole('button', { name: /gradebook settings/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /import csv/i }),
    ).not.toBeInTheDocument();
  });

  describe('out-of-range banner', () => {
    it('shows the banner when there are out-of-range grades', async () => {
      render(<GradebookIndex />, { state: populatedStateWithOutOfRangeGrade });
      expect(
        await screen.findByText(/outside their range/i),
      ).toBeInTheDocument();
    });

    it('shows the weighted-total wording when the weighted view is enabled', async () => {
      render(<GradebookIndex />, {
        state: populatedStateWithOutOfRangeGradeWeighted,
      });
      expect(
        await screen.findByText(
          /being capped or floored in the weighted total/i,
        ),
      ).toBeInTheDocument();
    });

    it('does not show the banner when all grades are in range', async () => {
      render(<GradebookIndex />, { state: populatedStateExternalInRange });
      await screen.findByRole('button', { name: /export/i }); // wait for load
      expect(
        screen.queryByText(/outside their range/i),
      ).not.toBeInTheDocument();
    });

    it('does not show the banner when there are no students', async () => {
      render(<GradebookIndex />, { state: noStudentsState });
      await screen.findByText('No students enrolled yet');
      expect(
        screen.queryByText(/outside their range/i),
      ).not.toBeInTheDocument();
    });
  });

  describe('weighted-view discoverability hint', () => {
    it('shows the hint to managers when the weighted view is off', async () => {
      render(<GradebookIndex />, { state: populatedStateManagerWeightedOff });
      expect(
        await screen.findByRole('link', { name: /gradebook settings/i }),
      ).toBeInTheDocument();
    });

    it('does not show the hint once the weighted view is enabled', async () => {
      render(<GradebookIndex />, { state: populatedStateManagerWeightedOn });
      await screen.findByText(/weighted total/i); // wait for data to load
      expect(
        screen.queryByRole('link', { name: /gradebook settings/i }),
      ).not.toBeInTheDocument();
    });

    it('does not show the hint to staff who cannot manage weights', async () => {
      render(<GradebookIndex />, { state: populatedState });
      await screen.findByRole('button', { name: /export/i }); // wait for load
      expect(
        screen.queryByRole('link', { name: /gradebook settings/i }),
      ).not.toBeInTheDocument();
    });
  });
});
