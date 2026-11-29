import type { AppDispatch, AppState, Operation } from 'store';
import type {
  ImportCommitSummary,
  ImportPreviewRequest,
  ImportPreviewResult,
  LevelContributionSaveData,
  UpdateWeightsPayload,
} from 'types/course/gradebook';

import CourseAPI from 'api/course';

import { actions } from './store';

// A page load: internal grades kept from an earlier visit may be stale, so they
// are dropped and reloaded as the tables ask for them.
const fetchGradebook = (): Operation => async (dispatch) => {
  dispatch(actions.resetStudentGrades());
  const response = await CourseAPI.gradebook.index();
  dispatch(actions.saveGradebook(response.data));
};

// Loads internal grades for the given students, skipping any already loaded or
// on their way, so callers can ask for every student they show. Students whose
// last request failed are skipped too, so they show an error instead of
// retrying on every page change; `retryFailed` (the export) includes them. On
// failure the students are marked failed.
export const fetchStudentGrades =
  (studentIds: number[], { retryFailed = false } = {}): Operation =>
  async (dispatch, getState) => {
    const { gradesByStudent, pendingStudentIds, failedStudentIds } =
      getState().gradebook;
    const missing = studentIds.filter(
      (id) =>
        !(id in gradesByStudent) &&
        !pendingStudentIds[id] &&
        (retryFailed || !failedStudentIds[id]),
    );
    if (missing.length === 0) return;

    dispatch(actions.requestStudentGrades(missing));
    try {
      const response = await CourseAPI.gradebook.grades(missing);
      dispatch(actions.saveStudentGrades(missing, response.data.submissions));
    } catch (error) {
      dispatch(actions.failStudentGrades(missing));
      throw error;
    }
  };

// While no weight is saved, the server splits 100 across the tabs that exist, in
// their order. Re-read the gradebook after adding, removing or reordering an
// external assessment, so the weighted view shows the server's new split. A
// failure here propagates: a stale split would also skew exported totals.
const refreshWeights = async (
  dispatch: AppDispatch,
  getState: () => AppState,
): Promise<void> => {
  if (!getState().gradebook.weightedViewEnabled) return;
  const response = await CourseAPI.gradebook.index();
  dispatch(actions.saveGradebook(response.data));
};

export const updateGradebookWeights =
  (
    weights: UpdateWeightsPayload['weights'],
    levelContribution?: LevelContributionSaveData,
    capTotal?: boolean,
  ): Operation =>
  async (dispatch) => {
    const payload: UpdateWeightsPayload = { weights };
    if (levelContribution) payload.levelContribution = levelContribution;
    if (capTotal !== undefined) payload.capTotal = capTotal;
    // The response is the index payload, so the saved weights and each student's
    // level contribution come from the server rather than being re-derived here.
    const response = await CourseAPI.gradebook.updateWeights(payload);
    dispatch(actions.saveGradebook(response.data));
  };

export const createExternalAssessment =
  (
    title: string,
    maximumGrade: number,
    floorAtZero: boolean,
    capAtMaximum: boolean,
    weight?: number,
  ): Operation =>
  async (dispatch, getState) => {
    const response = await CourseAPI.gradebook.createExternal({
      title,
      maximumGrade,
      floorAtZero,
      capAtMaximum,
      ...(weight === undefined ? {} : { weight }),
    });
    dispatch(actions.applyCreatedExternal(response.data));
    await refreshWeights(dispatch, getState);
  };

export const editExternalAssessment =
  (
    assessmentId: number,
    patch: {
      title?: string;
      maximumGrade?: number;
      floorAtZero?: boolean;
      capAtMaximum?: boolean;
      weight?: number;
    },
  ): Operation =>
  async (dispatch, getState) => {
    const response = await CourseAPI.gradebook.updateExternal(
      -assessmentId,
      patch,
    );
    dispatch(actions.updateExternalAssessment(response.data));
    if (patch.weight !== undefined) await refreshWeights(dispatch, getState);
  };

export const deleteExternalAssessment =
  (assessmentId: number): Operation =>
  async (dispatch, getState) => {
    await CourseAPI.gradebook.deleteExternal(-assessmentId);
    dispatch(actions.deleteExternalAssessment(assessmentId));
    await refreshWeights(dispatch, getState);
  };

// Optimistic: apply the new external order immediately, persist via one PUT.
// On failure, restore the previous order and rethrow so the caller can toast.
// `orderedAssessmentIds` are the negative serialized ids (store ids); the API
// wants the positive external ids, so we negate them.
export const reorderExternalAssessments =
  (orderedAssessmentIds: number[]): Operation =>
  async (dispatch, getState) => {
    const prevOrder = getState()
      .gradebook.assessments.filter((a) => a.external)
      .map((a) => a.id);
    dispatch(actions.reorderExternalAssessments(orderedAssessmentIds));
    try {
      await CourseAPI.gradebook.reorderExternals({
        orderedIds: orderedAssessmentIds.map((id) => -id),
      });
    } catch (error) {
      dispatch(actions.reorderExternalAssessments(prevOrder));
      throw error;
    }
    await refreshWeights(dispatch, getState);
  };

// Optimistic: apply the new grade immediately, then reconcile with the server.
// On failure, restore the previous value and rethrow so the caller can toast.
export const setExternalGrade =
  (assessmentId: number, studentId: number, grade: number | null): Operation =>
  async (dispatch, getState) => {
    const prev =
      getState().gradebook.externalGrades.find(
        (s) => s.studentId === studentId && s.assessmentId === assessmentId,
      )?.grade ?? null;
    dispatch(actions.setExternalGrade({ studentId, assessmentId, grade }));
    try {
      const response = await CourseAPI.gradebook.setExternalGrade(
        -assessmentId,
        {
          studentId,
          grade,
        },
      );
      dispatch(actions.setExternalGrade(response.data));
    } catch (error) {
      dispatch(
        actions.setExternalGrade({ studentId, assessmentId, grade: prev }),
      );
      throw error;
    }
  };

export const previewImport =
  (payload: ImportPreviewRequest): Operation<ImportPreviewResult> =>
  async () => {
    const response = await CourseAPI.gradebook.importPreview(payload);
    return response.data;
  };

export const commitImport =
  (
    payload: ImportPreviewRequest & { onConflict: 'keep' | 'replace' },
  ): Operation<ImportCommitSummary> =>
  async (dispatch) => {
    const response = await CourseAPI.gradebook.importCommit(payload);
    const refreshed = await CourseAPI.gradebook.index();
    dispatch(actions.saveGradebook(refreshed.data));
    return response.data;
  };

export default fetchGradebook;
