import reducer, { actions } from '../store';

const EXTERNAL_ASSESSMENTS = 'External Assessments';

const baseState = {
  categories: [],
  tabs: [
    { id: 1, title: 'T1', categoryId: 1, gradebookWeight: 50 },
    { id: 2, title: 'T2', categoryId: 1, gradebookWeight: 50 },
  ],
  assessments: [
    { id: 101, title: 'A1', tabId: 1, maxGrade: 100 },
    { id: 102, title: 'A2', tabId: 1, maxGrade: 100 },
  ],
  students: [],
  submissions: [],
  gamificationEnabled: false,
  weightedViewEnabled: false,
  canManageWeights: false,
  courseMaxLevel: 0,
  levelContribution: {
    enabled: false,
    formula: '',
    weight: 0,
    show: false,
    clamp: true,
  },
  capTotal: false,
  usingDefaultWeights: false,
};

describe('SAVE_GRADEBOOK reducer', () => {
  it('returns the initial state for an unknown action', () => {
    const next = reducer(undefined, { type: 'unknown' } as never);
    expect(next).toEqual({
      categories: [],
      tabs: [],
      assessments: [],
      students: [],
      submissions: [],
      gamificationEnabled: false,
      weightedViewEnabled: false,
      canManageWeights: false,
      courseMaxLevel: 0,
      levelContribution: {
        enabled: false,
        formula: '',
        weight: 0,
        show: false,
        clamp: true,
      },
      capTotal: false,
      usingDefaultWeights: false,
    });
  });

  it('hydrates every field from the payload', () => {
    const next = reducer(
      undefined,
      actions.saveGradebook({
        categories: [{ id: 1, title: 'C' }],
        tabs: [{ id: 10, title: 'T', categoryId: 1, gradebookWeight: 50 }],
        assessments: [{ id: 100, title: 'A', tabId: 10, maxGrade: 100 }],
        students: [],
        submissions: [{ studentId: 1, assessmentId: 100, grade: 8 }],
        gamificationEnabled: true,
        weightedViewEnabled: true,
        canManageWeights: true,
        courseMaxLevel: 0,
        levelContribution: {
          enabled: false,
          formula: '',
          weight: 0,
          show: false,
          clamp: true,
        },
        capTotal: true,
        usingDefaultWeights: true,
      }),
    );
    expect(next.categories).toHaveLength(1);
    expect(next.tabs[0].gradebookWeight).toBe(50);
    expect(next.assessments[0].id).toBe(100);
    expect(next.submissions[0].grade).toBe(8);
    expect(next.gamificationEnabled).toBe(true);
    expect(next.weightedViewEnabled).toBe(true);
    expect(next.canManageWeights).toBe(true);
    expect(next.capTotal).toBe(true);
    expect(next.usingDefaultWeights).toBe(true);
  });

  it('defaults capTotal and usingDefaultWeights to false when the payload omits them', () => {
    const next = reducer(
      undefined,
      actions.saveGradebook({
        categories: [],
        tabs: [],
        assessments: [],
        students: [],
        submissions: [],
        gamificationEnabled: false,
        weightedViewEnabled: true,
        canManageWeights: true,
        courseMaxLevel: 0,
        levelContribution: {
          enabled: false,
          formula: '',
          weight: 0,
          show: false,
          clamp: true,
        },
      }),
    );
    expect(next.capTotal).toBe(false);
    expect(next.usingDefaultWeights).toBe(false);
  });
});

describe('level contribution', () => {
  it('stores levelContribution and courseMaxLevel on SAVE_GRADEBOOK', () => {
    const data = {
      categories: [],
      tabs: [],
      assessments: [],
      students: [],
      submissions: [],
      gamificationEnabled: true,
      weightedViewEnabled: true,
      canManageWeights: true,
      courseMaxLevel: 20,
      levelContribution: {
        enabled: true,
        formula: 'level / 20 * 8',
        weight: 8,
        show: true,
        clamp: true,
      },
    };
    const next = reducer(undefined, actions.saveGradebook(data));
    expect(next.courseMaxLevel).toBe(20);
    expect(next.levelContribution.enabled).toBe(true);
    expect(next.levelContribution.weight).toBe(8);
  });
});

describe('external assessment reducers', () => {
  const state = {
    categories: [{ id: 1, title: 'Cat A' }],
    tabs: [{ id: 10, title: 'Tab 1', categoryId: 1 }],
    assessments: [{ id: 100, title: 'Quiz 1', tabId: 10, maxGrade: 10 }],
    students: [],
    submissions: [{ studentId: 1, assessmentId: 100, grade: 8 }],
    gamificationEnabled: false,
    userId: 0,
    weightedViewEnabled: false,
    canManageWeights: true,
    levelContribution: {
      enabled: false,
      formula: '',
      weight: 0,
      show: false,
      clamp: true,
    },
    courseMaxLevel: 0,
    capTotal: false,
    usingDefaultWeights: false,
  };

  it('applyCreatedExternal adds category, tab and assessment', () => {
    const next = reducer(
      state,
      actions.applyCreatedExternal({
        assessment: {
          id: -5,
          title: 'Midterm',
          tabId: 200,
          maxGrade: 50,
          external: true,
        },
        tab: { id: 200, title: 'Midterm', categoryId: 2 },
        category: { id: 2, title: EXTERNAL_ASSESSMENTS },
      }),
    );
    expect(next.categories.find((c) => c.id === 2)?.title).toBe(
      EXTERNAL_ASSESSMENTS,
    );
    expect(next.tabs.find((t) => t.id === 200)?.title).toBe('Midterm');
    expect(next.assessments.find((a) => a.id === -5)?.external).toBe(true);
  });

  it('applyCreatedExternal does not duplicate existing category, tab, or assessment', () => {
    const seeded = {
      ...state,
      categories: [...state.categories, { id: 2, title: EXTERNAL_ASSESSMENTS }],
      tabs: [...state.tabs, { id: 200, title: 'Midterm', categoryId: 2 }],
    };
    const next = reducer(
      seeded,
      actions.applyCreatedExternal({
        assessment: {
          id: -6,
          title: 'Final',
          tabId: 200,
          maxGrade: 100,
          external: true,
        },
        tab: { id: 200, title: 'Midterm', categoryId: 2 },
        category: { id: 2, title: EXTERNAL_ASSESSMENTS },
      }),
    );
    expect(next.categories.filter((c) => c.id === 2)).toHaveLength(1);
    expect(next.tabs.filter((t) => t.id === 200)).toHaveLength(1);
    expect(next.assessments.filter((a) => a.id === -6)).toHaveLength(1);
  });

  it('updateExternalAssessment changes title and maxGrade and syncs tab title', () => {
    const seeded = {
      ...state,
      assessments: [
        ...state.assessments,
        { id: -5, title: 'Midterm', tabId: 200, maxGrade: 50, external: true },
      ],
      tabs: [...state.tabs, { id: 200, title: 'Midterm', categoryId: 2 }],
    };
    const next = reducer(
      seeded,
      actions.updateExternalAssessment({
        assessment: {
          id: -5,
          title: 'Midterm Exam',
          tabId: 200,
          maxGrade: 60,
          external: true,
        },
        tab: { id: 200, title: 'Midterm Exam', categoryId: 2 },
      }),
    );
    expect(next.assessments.find((a) => a.id === -5)?.title).toBe(
      'Midterm Exam',
    );
    expect(next.assessments.find((a) => a.id === -5)?.maxGrade).toBe(60);
    expect(next.tabs.find((t) => t.id === 200)?.title).toBe('Midterm Exam');
  });

  it('updateExternalAssessment writes tab.gradebookWeight when provided and preserves it when omitted', () => {
    const seeded = {
      ...state,
      assessments: [
        ...state.assessments,
        { id: -5, title: 'Midterm', tabId: 200, maxGrade: 50, external: true },
      ],
      tabs: [
        ...state.tabs,
        { id: 200, title: 'Midterm', categoryId: 2, gradebookWeight: 40 },
      ],
    };
    const withWeight = reducer(
      seeded,
      actions.updateExternalAssessment({
        assessment: {
          id: -5,
          title: 'M',
          tabId: 200,
          maxGrade: 50,
          external: true,
        },
        tab: { id: 200, title: 'M', categoryId: 2, gradebookWeight: 75 },
      }),
    );
    expect(withWeight.tabs.find((t) => t.id === 200)?.gradebookWeight).toBe(75);

    const noWeight = reducer(
      seeded,
      actions.updateExternalAssessment({
        assessment: {
          id: -5,
          title: 'M',
          tabId: 200,
          maxGrade: 50,
          external: true,
        },
        tab: { id: 200, title: 'M', categoryId: 2 },
      }),
    );
    expect(noWeight.tabs.find((t) => t.id === 200)?.gradebookWeight).toBe(40);
  });

  it('deleteExternalAssessment removes the assessment and its now-empty tab', () => {
    const seeded = {
      ...state,
      assessments: [
        ...state.assessments,
        { id: -5, title: 'Midterm', tabId: 200, maxGrade: 50, external: true },
      ],
      tabs: [...state.tabs, { id: 200, title: 'Midterm', categoryId: 2 }],
      submissions: [
        ...state.submissions,
        { studentId: 1, assessmentId: -5, grade: 30 },
      ],
    };
    const next = reducer(seeded, actions.deleteExternalAssessment(-5));
    expect(next.assessments.find((a) => a.id === -5)).toBeUndefined();
    expect(next.tabs.find((t) => t.id === 200)).toBeUndefined();
    expect(next.submissions.find((s) => s.assessmentId === -5)).toBeUndefined();
  });

  it('deleteExternalAssessment drops the synthetic category once its last external is gone', () => {
    const seeded = {
      ...state,
      categories: [...state.categories, { id: 2, title: EXTERNAL_ASSESSMENTS }],
      assessments: [
        ...state.assessments,
        { id: -5, title: 'Midterm', tabId: 200, maxGrade: 50, external: true },
      ],
      tabs: [...state.tabs, { id: 200, title: 'Midterm', categoryId: 2 }],
    };
    const next = reducer(seeded, actions.deleteExternalAssessment(-5));
    expect(next.categories.find((c) => c.id === 2)).toBeUndefined();
    expect(next.categories.find((c) => c.id === 1)).toBeDefined();
  });

  it('deleteExternalAssessment keeps the category while other externals remain', () => {
    const seeded = {
      ...state,
      categories: [...state.categories, { id: 2, title: EXTERNAL_ASSESSMENTS }],
      assessments: [
        ...state.assessments,
        { id: -5, title: 'Midterm', tabId: 200, maxGrade: 50, external: true },
        { id: -6, title: 'Final', tabId: 201, maxGrade: 100, external: true },
      ],
      tabs: [
        ...state.tabs,
        { id: 200, title: 'Midterm', categoryId: 2 },
        { id: 201, title: 'Final', categoryId: 2 },
      ],
    };
    const next = reducer(seeded, actions.deleteExternalAssessment(-5));
    expect(next.categories.find((c) => c.id === 2)).toBeDefined();
    expect(next.tabs.find((t) => t.id === 201)).toBeDefined();
  });

  it('setExternalGrade upserts a submission row by (studentId, assessmentId)', () => {
    const inserted = reducer(
      state,
      actions.setExternalGrade({ studentId: 1, assessmentId: -5, grade: 42 }),
    );
    expect(
      inserted.submissions.find(
        (s) => s.studentId === 1 && s.assessmentId === -5,
      )?.grade,
    ).toBe(42);

    const updated = reducer(
      inserted,
      actions.setExternalGrade({ studentId: 1, assessmentId: -5, grade: 17 }),
    );
    expect(
      updated.submissions.filter(
        (s) => s.studentId === 1 && s.assessmentId === -5,
      ),
    ).toHaveLength(1);
    expect(
      updated.submissions.find(
        (s) => s.studentId === 1 && s.assessmentId === -5,
      )?.grade,
    ).toBe(17);
  });

  it('setExternalGrade can clear a grade to null', () => {
    const next = reducer(
      state,
      actions.setExternalGrade({ studentId: 1, assessmentId: -5, grade: null }),
    );
    expect(
      next.submissions.find((s) => s.studentId === 1 && s.assessmentId === -5)
        ?.grade,
    ).toBeNull();
  });

  it('UPDATE_EXTERNAL_ASSESSMENT copies bound flags', () => {
    const seed = (overrides = {}): ReturnType<typeof reducer> =>
      reducer(
        undefined,
        actions.saveGradebook({
          categories: [],
          tabs: [{ id: -1, title: 'Ext', categoryId: -1 }],
          assessments: [
            {
              id: -1,
              title: 'Ext',
              tabId: -1,
              maxGrade: 50,
              external: true,
              floorAtZero: true,
              capAtMaximum: true,
            },
          ],
          students: [],
          submissions: [],
          gamificationEnabled: false,
          weightedViewEnabled: true,
          canManageWeights: true,
          courseMaxLevel: 0,
          levelContribution: {
            enabled: false,
            formula: '',
            weight: 0,
            show: false,
            clamp: true,
          },
          ...overrides,
        }),
      );

    const next = reducer(
      seed(),
      actions.updateExternalAssessment({
        assessment: {
          id: -1,
          title: 'Ext',
          tabId: -1,
          maxGrade: 50,
          external: true,
          floorAtZero: false,
          capAtMaximum: false,
        },
        tab: { id: -1, title: 'Ext', categoryId: -1 },
      }),
    );
    const a = next.assessments.find((x) => x.id === -1)!;
    expect(a.floorAtZero).toBe(false);
    expect(a.capAtMaximum).toBe(false);
  });

  it('REORDER_EXTERNAL_ASSESSMENTS permutes external assessments and their synthetic tabs', () => {
    const externalState = {
      ...baseState,
      tabs: [
        { id: -1, title: 'Quiz', categoryId: -1 },
        { id: -2, title: 'Exam', categoryId: -1 },
      ],
      assessments: [
        { id: -1, title: 'Quiz', tabId: -1, maxGrade: 10, external: true },
        { id: -2, title: 'Exam', tabId: -2, maxGrade: 20, external: true },
      ],
    };
    const next = reducer(
      externalState,
      actions.reorderExternalAssessments([-2, -1]),
    );
    expect(next.assessments.map((a) => a.id)).toEqual([-2, -1]);
    expect(next.tabs.map((t) => t.id)).toEqual([-2, -1]);
  });

  it('deleteExternalAssessment is a no-op for an unknown id', () => {
    const seeded = {
      ...state,
      categories: [...state.categories, { id: 2, title: EXTERNAL_ASSESSMENTS }],
      assessments: [
        ...state.assessments,
        { id: -5, title: 'Midterm', tabId: 200, maxGrade: 50, external: true },
      ],
      tabs: [...state.tabs, { id: 200, title: 'Midterm', categoryId: 2 }],
    };
    const next = reducer(seeded, actions.deleteExternalAssessment(-999));
    expect(next.assessments.find((a) => a.id === -5)).toBeDefined();
    expect(next.tabs.find((t) => t.id === 200)).toBeDefined();
    expect(next.categories.find((c) => c.id === 2)).toBeDefined();
  });
});
