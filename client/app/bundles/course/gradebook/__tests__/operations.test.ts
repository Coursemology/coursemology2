import type { AppDispatch } from 'store';

import CourseAPI from 'api/course';

import fetchGradebook, {
  commitImport,
  createExternalAssessment,
  deleteExternalAssessment,
  editExternalAssessment,
  fetchStudentGrades,
  previewImport,
  reorderExternalAssessments,
  setExternalGrade,
  updateGradebookWeights,
} from '../operations';

const REORDER = 'course/gradebook/REORDER_EXTERNAL_ASSESSMENTS';

const externals = [
  { id: -1, title: 'A', tabId: -1, maxGrade: 10, external: true },
  { id: -2, title: 'B', tabId: -2, maxGrade: 10, external: true },
];

// Minimal thunk harness: record plain actions, stub getState.
const harness = (): {
  dispatched: { type: string; payload: unknown }[];
  dispatch: AppDispatch;
  getState: () => never;
} => {
  const dispatched: { type: string; payload: unknown }[] = [];
  return {
    dispatched,
    // The operation only dispatches plain { type, payload } actions, which we
    // record; cast to AppDispatch so it satisfies the thunk's dispatch param.
    dispatch: ((a: { type: string; payload: unknown }) => {
      dispatched.push(a);
      return a;
    }) as unknown as AppDispatch,
    getState: () => ({ gradebook: { assessments: externals } }) as never,
  };
};

describe('reorderExternalAssessments', () => {
  afterEach(() => jest.restoreAllMocks());

  it('applies optimistically, then reverts and rethrows when the PUT fails', async () => {
    const { dispatched, dispatch, getState } = harness();
    jest
      .spyOn(CourseAPI.gradebook, 'reorderExternals')
      .mockRejectedValue(new Error('network'));

    await expect(
      reorderExternalAssessments([-2, -1])(dispatch, getState, {}),
    ).rejects.toThrow('network');

    const reorders = dispatched.filter((a) => a.type === REORDER);
    expect(reorders[0].payload).toEqual([-2, -1]); // optimistic apply
    expect(reorders[reorders.length - 1].payload).toEqual([-1, -2]); // rolled back to original
  });

  it('does not roll back on success', async () => {
    const { dispatched, dispatch, getState } = harness();
    jest
      .spyOn(CourseAPI.gradebook, 'reorderExternals')
      .mockResolvedValue({ data: undefined } as never);

    await reorderExternalAssessments([-2, -1])(dispatch, getState, {});

    const reorders = dispatched.filter((a) => a.type === REORDER);
    expect(reorders).toHaveLength(1);
    expect(reorders[0].payload).toEqual([-2, -1]);
  });

  it('calls the API with positive external ids (negated store ids)', async () => {
    const { dispatch, getState } = harness();
    const spy = jest
      .spyOn(CourseAPI.gradebook, 'reorderExternals')
      .mockResolvedValue({ data: undefined } as never);

    await reorderExternalAssessments([-2, -1])(dispatch, getState, {});

    expect(spy).toHaveBeenCalledWith({ orderedIds: [2, 1] });
  });

  it('rolls back only external assessments in their stored order', async () => {
    const dispatched: { type: string; payload: unknown }[] = [];
    const dispatch = ((a: { type: string; payload: unknown }) => {
      dispatched.push(a);
      return a;
    }) as unknown as AppDispatch;
    const getState = (() => ({
      gradebook: {
        assessments: [
          { id: 5, external: false },
          ...externals, // ids -1, -2
        ],
      },
    })) as unknown as () => never;
    jest
      .spyOn(CourseAPI.gradebook, 'reorderExternals')
      .mockRejectedValue(new Error('network'));

    await expect(
      reorderExternalAssessments([-2, -1])(dispatch, getState, {}),
    ).rejects.toThrow('network');

    const reorders = dispatched.filter((a) => a.type === REORDER);
    expect(reorders[reorders.length - 1].payload).toEqual([-1, -2]);
  });
});

describe('setExternalGrade', () => {
  afterEach(() => jest.restoreAllMocks());

  const gradeHarness = (
    submissions: {
      studentId: number;
      assessmentId: number;
      grade: number | null;
    }[],
  ): {
    dispatched: { type: string; payload: unknown }[];
    dispatch: AppDispatch;
    getState: () => never;
  } => {
    const dispatched: { type: string; payload: unknown }[] = [];
    return {
      dispatched,
      dispatch: ((a: { type: string; payload: unknown }) => {
        dispatched.push(a);
        return a;
      }) as unknown as AppDispatch,
      getState: () => ({ gradebook: { externalGrades: submissions } }) as never,
    };
  };

  const SET = 'course/gradebook/SET_EXTERNAL_GRADE';

  it('applies optimistically, calls the API with the negated id, then reconciles', async () => {
    const { dispatched, dispatch, getState } = gradeHarness([
      { studentId: 7, assessmentId: -1, grade: 3 },
    ]);
    const spy = jest
      .spyOn(CourseAPI.gradebook, 'setExternalGrade')
      .mockResolvedValue({
        data: { studentId: 7, assessmentId: -1, grade: 9 },
      } as never);

    await setExternalGrade(-1, 7, 9)(dispatch, getState, {});

    expect(spy).toHaveBeenCalledWith(1, { studentId: 7, grade: 9 });
    const sets = dispatched.filter((a) => a.type === SET);
    expect(sets[0].payload).toEqual({
      studentId: 7,
      assessmentId: -1,
      grade: 9,
    }); // optimistic
    expect(sets[sets.length - 1].payload).toEqual({
      studentId: 7,
      assessmentId: -1,
      grade: 9,
    }); // reconciled from response.data
  });

  it('restores the prior grade and rethrows when the PUT fails', async () => {
    const { dispatched, dispatch, getState } = gradeHarness([
      { studentId: 7, assessmentId: -1, grade: 3 },
    ]);
    jest
      .spyOn(CourseAPI.gradebook, 'setExternalGrade')
      .mockRejectedValue(new Error('network'));

    await expect(
      setExternalGrade(-1, 7, 9)(dispatch, getState, {}),
    ).rejects.toThrow('network');

    const sets = dispatched.filter((a) => a.type === SET);
    expect(sets[0].payload).toEqual({
      studentId: 7,
      assessmentId: -1,
      grade: 9,
    }); // optimistic
    expect(sets[sets.length - 1].payload).toEqual({
      studentId: 7,
      assessmentId: -1,
      grade: 3,
    }); // rolled back to prev
  });

  it('rolls back to null when no prior submission exists', async () => {
    const { dispatched, dispatch, getState } = gradeHarness([]);
    jest
      .spyOn(CourseAPI.gradebook, 'setExternalGrade')
      .mockRejectedValue(new Error('network'));

    await expect(
      setExternalGrade(-1, 7, 9)(dispatch, getState, {}),
    ).rejects.toThrow('network');

    const sets = dispatched.filter((a) => a.type === SET);
    expect(sets[sets.length - 1].payload).toEqual({
      studentId: 7,
      assessmentId: -1,
      grade: null,
    });
  });
});

describe('createExternalAssessment', () => {
  afterEach(() => jest.restoreAllMocks());

  const createHarness = (): {
    dispatch: AppDispatch;
    getState: () => never;
  } => ({
    dispatch: ((a: unknown) => a) as unknown as AppDispatch,
    getState: (() => ({ gradebook: {} })) as unknown as () => never,
  });

  it('omits weight from the payload when undefined', async () => {
    const { dispatch, getState } = createHarness();
    const spy = jest
      .spyOn(CourseAPI.gradebook, 'createExternal')
      .mockResolvedValue({ data: {} } as never);

    await createExternalAssessment(
      'A',
      10,
      true,
      false,
    )(dispatch, getState, {});

    expect(spy).toHaveBeenCalledWith({
      title: 'A',
      maximumGrade: 10,
      floorAtZero: true,
      capAtMaximum: false,
    });
  });

  it('includes weight in the payload when provided', async () => {
    const { dispatch, getState } = createHarness();
    const spy = jest
      .spyOn(CourseAPI.gradebook, 'createExternal')
      .mockResolvedValue({ data: {} } as never);

    await createExternalAssessment(
      'A',
      10,
      true,
      false,
      2,
    )(dispatch, getState, {});

    expect(spy).toHaveBeenCalledWith({
      title: 'A',
      maximumGrade: 10,
      floorAtZero: true,
      capAtMaximum: false,
      weight: 2,
    });
  });
});

describe('id-negating thunks', () => {
  afterEach(() => jest.restoreAllMocks());

  const noopHarness = (): { dispatch: AppDispatch; getState: () => never } => ({
    dispatch: ((a: unknown) => a) as unknown as AppDispatch,
    getState: (() => ({ gradebook: {} })) as unknown as () => never,
  });

  it('editExternalAssessment negates the id and forwards the patch', async () => {
    const { dispatch, getState } = noopHarness();
    const spy = jest
      .spyOn(CourseAPI.gradebook, 'updateExternal')
      .mockResolvedValue({ data: {} } as never);

    await editExternalAssessment(-3, { maximumGrade: 20 })(
      dispatch,
      getState,
      {},
    );

    expect(spy).toHaveBeenCalledWith(3, { maximumGrade: 20 });
  });

  it('deleteExternalAssessment negates the id for the API but dispatches the original id', async () => {
    const dispatched: { type: string; payload: unknown }[] = [];
    const dispatch = ((a: { type: string; payload: unknown }) => {
      dispatched.push(a);
      return a;
    }) as unknown as AppDispatch;
    const spy = jest
      .spyOn(CourseAPI.gradebook, 'deleteExternal')
      .mockResolvedValue({ data: undefined } as never);

    await deleteExternalAssessment(-3)(
      dispatch,
      (() => ({ gradebook: {} })) as never,
      {},
    );

    expect(spy).toHaveBeenCalledWith(3);
    expect(dispatched).toContainEqual({
      type: 'course/gradebook/DELETE_EXTERNAL_ASSESSMENT',
      payload: -3,
    });
  });
});

// While no weight is saved, the server's default split depends on which external
// assessments exist and their order, so changing either re-reads the gradebook.
describe('refreshing the gradebook after external-assessment changes', () => {
  afterEach(() => jest.restoreAllMocks());

  const SAVE = 'course/gradebook/SAVE_GRADEBOOK';

  const refreshHarness = (
    weightedViewEnabled: boolean,
  ): {
    dispatched: { type: string; payload: unknown }[];
    dispatch: AppDispatch;
    getState: () => never;
  } => {
    const dispatched: { type: string; payload: unknown }[] = [];
    return {
      dispatched,
      dispatch: ((a: { type: string; payload: unknown }) => {
        dispatched.push(a);
        return a;
      }) as unknown as AppDispatch,
      getState: (() => ({
        gradebook: { assessments: externals, weightedViewEnabled },
      })) as unknown as () => never,
    };
  };

  const mockIndex = (): jest.SpyInstance =>
    jest
      .spyOn(CourseAPI.gradebook, 'index')
      .mockResolvedValue({ data: { refreshed: true } } as never);

  it('re-reads the gradebook after creating an external assessment in the weighted view', async () => {
    const { dispatched, dispatch, getState } = refreshHarness(true);
    jest
      .spyOn(CourseAPI.gradebook, 'createExternal')
      .mockResolvedValue({ data: { created: true } } as never);
    const index = mockIndex();

    await createExternalAssessment('A', 10, true, true)(dispatch, getState, {});

    expect(index).toHaveBeenCalledTimes(1);
    expect(dispatched.map((a) => a.type)).toEqual([
      'course/gradebook/APPLY_CREATED_EXTERNAL',
      SAVE,
    ]);
    expect(dispatched[1].payload).toEqual({ refreshed: true });
  });

  it('re-reads the gradebook after deleting an external assessment in the weighted view', async () => {
    const { dispatched, dispatch, getState } = refreshHarness(true);
    jest
      .spyOn(CourseAPI.gradebook, 'deleteExternal')
      .mockResolvedValue({ data: undefined } as never);
    const index = mockIndex();

    await deleteExternalAssessment(-1)(dispatch, getState, {});

    expect(index).toHaveBeenCalledTimes(1);
    expect(dispatched.at(-1)).toEqual({
      type: SAVE,
      payload: { refreshed: true },
    });
  });

  it('re-reads the gradebook after a successful reorder, but not after a failed one', async () => {
    const ok = refreshHarness(true);
    jest
      .spyOn(CourseAPI.gradebook, 'reorderExternals')
      .mockResolvedValueOnce({ data: undefined } as never)
      .mockRejectedValueOnce(new Error('boom'));
    const index = mockIndex();

    await reorderExternalAssessments([-2, -1])(ok.dispatch, ok.getState, {});
    expect(index).toHaveBeenCalledTimes(1);
    expect(ok.dispatched.at(-1)?.type).toBe(SAVE);

    const failed = refreshHarness(true);
    await expect(
      reorderExternalAssessments([-2, -1])(
        failed.dispatch,
        failed.getState,
        {},
      ),
    ).rejects.toThrow('boom');
    expect(index).toHaveBeenCalledTimes(1);
  });

  it('re-reads the gradebook after an edit only when it sends a weight', async () => {
    const { dispatch, getState } = refreshHarness(true);
    jest
      .spyOn(CourseAPI.gradebook, 'updateExternal')
      .mockResolvedValue({ data: {} } as never);
    const index = mockIndex();

    await editExternalAssessment(-1, { title: 'B' })(dispatch, getState, {});
    expect(index).not.toHaveBeenCalled();

    await editExternalAssessment(-1, { weight: 20 })(dispatch, getState, {});
    expect(index).toHaveBeenCalledTimes(1);
  });

  it('does not re-read the gradebook outside the weighted view', async () => {
    const { dispatch, getState } = refreshHarness(false);
    jest
      .spyOn(CourseAPI.gradebook, 'createExternal')
      .mockResolvedValue({ data: {} } as never);
    jest
      .spyOn(CourseAPI.gradebook, 'deleteExternal')
      .mockResolvedValue({ data: undefined } as never);
    const index = mockIndex();

    await createExternalAssessment('A', 10, true, true)(dispatch, getState, {});
    await deleteExternalAssessment(-1)(dispatch, getState, {});

    expect(index).not.toHaveBeenCalled();
  });
});

describe('commitImport', () => {
  afterEach(() => jest.restoreAllMocks());

  it('commits, refreshes the gradebook, and returns the commit summary', async () => {
    const dispatched: { type: string; payload: unknown }[] = [];
    const dispatch = ((a: { type: string; payload: unknown }) => {
      dispatched.push(a);
      return a;
    }) as unknown as AppDispatch;
    jest
      .spyOn(CourseAPI.gradebook, 'importCommit')
      .mockResolvedValue({ data: { inserted: 2 } } as never);
    jest
      .spyOn(CourseAPI.gradebook, 'index')
      .mockResolvedValue({ data: { refreshed: true } } as never);

    const summary = await commitImport({ onConflict: 'replace' } as never)(
      dispatch,
      (() => ({})) as never,
      {},
    );

    expect(summary).toEqual({ inserted: 2 });
    expect(dispatched).toContainEqual({
      type: 'course/gradebook/SAVE_GRADEBOOK',
      payload: { refreshed: true },
    });
  });
});

describe('simple pass-through thunks', () => {
  afterEach(() => jest.restoreAllMocks());

  const passHarness = (): {
    dispatched: { type: string; payload: unknown }[];
    dispatch: AppDispatch;
    getState: () => never;
  } => {
    const dispatched: { type: string; payload: unknown }[] = [];
    return {
      dispatched,
      dispatch: ((a: { type: string; payload: unknown }) => {
        dispatched.push(a);
        return a;
      }) as unknown as AppDispatch,
      getState: (() => ({})) as unknown as () => never,
    };
  };

  // A page load drops internal grades from an earlier visit, which may be stale.
  it('fetchGradebook resets loaded grades, then dispatches saveGradebook with the index response', async () => {
    const { dispatched, dispatch, getState } = passHarness();
    jest
      .spyOn(CourseAPI.gradebook, 'index')
      .mockResolvedValue({ data: { loaded: true } } as never);

    await fetchGradebook()(dispatch, getState, {});

    expect(dispatched).toEqual([
      { type: 'course/gradebook/RESET_STUDENT_GRADES' },
      { type: 'course/gradebook/SAVE_GRADEBOOK', payload: { loaded: true } },
    ]);
  });

  // The response is the index payload, so the saved weights and the server's
  // per-student level contributions replace the store wholesale.
  it('updateGradebookWeights wraps weights and dispatches saveGradebook with the response', async () => {
    const { dispatched, dispatch, getState } = passHarness();
    const spy = jest
      .spyOn(CourseAPI.gradebook, 'updateWeights')
      .mockResolvedValue({ data: { saved: true } } as never);

    await updateGradebookWeights([])(dispatch, getState, {});

    expect(spy).toHaveBeenCalledWith({ weights: [] });
    expect(dispatched).toEqual([
      { type: 'course/gradebook/SAVE_GRADEBOOK', payload: { saved: true } },
    ]);
  });

  it('previewImport returns the API data without dispatching', async () => {
    const { dispatched, dispatch, getState } = passHarness();
    jest
      .spyOn(CourseAPI.gradebook, 'importPreview')
      .mockResolvedValue({ data: { conflicts: [] } } as never);

    const result = await previewImport({} as never)(dispatch, getState, {});

    expect(result).toEqual({ conflicts: [] });
    expect(dispatched).toHaveLength(0);
  });
});

describe('updateGradebookWeights capTotal', () => {
  afterEach(() => jest.restoreAllMocks());

  it('sends capTotal in the request', async () => {
    const { dispatch, getState } = harness();
    const spy = jest
      .spyOn(CourseAPI.gradebook, 'updateWeights')
      .mockResolvedValue({ data: { capTotal: true } } as never);

    await updateGradebookWeights([], undefined, true)(dispatch, getState, {});

    expect(spy).toHaveBeenCalledWith(
      expect.objectContaining({ capTotal: true }),
    );
  });

  it('omits capTotal from the request when it is not provided', async () => {
    const { dispatch, getState } = harness();
    const spy = jest
      .spyOn(CourseAPI.gradebook, 'updateWeights')
      .mockResolvedValue({ data: { weights: [] } } as never);

    await updateGradebookWeights([])(dispatch, getState, {});

    expect(spy).toHaveBeenCalledWith(
      expect.not.objectContaining({ capTotal: expect.anything() }),
    );
  });
});

describe('fetchStudentGrades', () => {
  afterEach(() => jest.restoreAllMocks());

  const studentGradesHarness = (
    gradesByStudent: Record<number, unknown[]> = {},
    pendingStudentIds: Record<number, true> = {},
    failedStudentIds: Record<number, true> = {},
  ): {
    dispatched: { type: string; payload: unknown }[];
    dispatch: AppDispatch;
    getState: () => never;
  } => {
    const dispatched: { type: string; payload: unknown }[] = [];
    return {
      dispatched,
      dispatch: ((a: { type: string; payload: unknown }) => {
        dispatched.push(a);
        return a;
      }) as unknown as AppDispatch,
      getState: (() => ({
        gradebook: { gradesByStudent, pendingStudentIds, failedStudentIds },
      })) as unknown as () => never,
    };
  };

  const REQUEST = 'course/gradebook/REQUEST_STUDENT_GRADES';
  const SAVE = 'course/gradebook/SAVE_STUDENT_GRADES';
  const FAIL = 'course/gradebook/FAIL_STUDENT_GRADES';

  it('requests only students neither loaded nor pending, then saves their grades', async () => {
    const { dispatched, dispatch, getState } = studentGradesHarness(
      { 1: [] },
      { 2: true },
    );
    const submissions = [{ studentId: 3, assessmentId: 100, grade: 8 }];
    const spy = jest
      .spyOn(CourseAPI.gradebook, 'grades')
      .mockResolvedValue({ data: { submissions } } as never);

    await fetchStudentGrades([1, 2, 3, 4])(dispatch, getState, {});

    expect(spy).toHaveBeenCalledWith([3, 4]);
    expect(dispatched).toEqual([
      { type: REQUEST, payload: [3, 4] },
      { type: SAVE, payload: { studentIds: [3, 4], submissions } },
    ]);
  });

  // A failed student shows an error rather than retrying on every page change.
  it('skips students whose last request failed', async () => {
    const { dispatched, dispatch, getState } = studentGradesHarness(
      {},
      {},
      { 1: true },
    );
    const spy = jest
      .spyOn(CourseAPI.gradebook, 'grades')
      .mockResolvedValue({ data: { submissions: [] } } as never);

    await fetchStudentGrades([1, 2])(dispatch, getState, {});

    expect(spy).toHaveBeenCalledWith([2]);
    expect(dispatched[0]).toEqual({ type: REQUEST, payload: [2] });
  });

  it('includes students whose last request failed when the export retries them', async () => {
    const { dispatch, getState } = studentGradesHarness({}, {}, { 1: true });
    const spy = jest
      .spyOn(CourseAPI.gradebook, 'grades')
      .mockResolvedValue({ data: { submissions: [] } } as never);

    await fetchStudentGrades([1, 2], { retryFailed: true })(
      dispatch,
      getState,
      {},
    );

    expect(spy).toHaveBeenCalledWith([1, 2]);
  });

  it('sends no request when every student is loaded or pending', async () => {
    const { dispatched, dispatch, getState } = studentGradesHarness(
      { 1: [] },
      { 2: true },
    );
    const spy = jest.spyOn(CourseAPI.gradebook, 'grades');

    await fetchStudentGrades([1, 2])(dispatch, getState, {});

    expect(spy).not.toHaveBeenCalled();
    expect(dispatched).toEqual([]);
  });

  it('stops treating the students as pending and rethrows when the request fails', async () => {
    const { dispatched, dispatch, getState } = studentGradesHarness();
    jest
      .spyOn(CourseAPI.gradebook, 'grades')
      .mockRejectedValue(new Error('boom'));

    await expect(
      fetchStudentGrades([5, 6])(dispatch, getState, {}),
    ).rejects.toThrow('boom');

    expect(dispatched).toEqual([
      { type: REQUEST, payload: [5, 6] },
      { type: FAIL, payload: [5, 6] },
    ]);
  });
});
