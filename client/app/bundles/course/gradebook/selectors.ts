import { createSelector } from '@reduxjs/toolkit';
import type { AppState } from 'store';
import type { SubmissionData } from 'types/course/gradebook';

type GradebookState = AppState['gradebook'];

function getLocalState(state: AppState): GradebookState {
  return state.gradebook;
}

export const getCategories = (state: AppState): GradebookState['categories'] =>
  getLocalState(state).categories;
export const getTabs = (state: AppState): GradebookState['tabs'] =>
  getLocalState(state).tabs;
export const getAssessments = (
  state: AppState,
): GradebookState['assessments'] => getLocalState(state).assessments;
export const getStudents = (state: AppState): GradebookState['students'] =>
  getLocalState(state).students;
const getExternalGrades = (state: AppState): GradebookState['externalGrades'] =>
  getLocalState(state).externalGrades;
const getGradesByStudent = (
  state: AppState,
): GradebookState['gradesByStudent'] => getLocalState(state).gradesByStudent;

// External grades plus every loaded student's internal grades, in the flat
// shape the tables and the weighted-total helpers take.
export const getSubmissions = createSelector(
  [getExternalGrades, getGradesByStudent],
  (externalGrades, gradesByStudent): SubmissionData[] =>
    externalGrades.concat(...Object.values(gradesByStudent)),
);

// Students whose internal grades have loaded. Everyone else shows a loading
// indicator, or an error icon if their request failed, in place of those grades.
export const getLoadedStudentIds = createSelector(
  [getGradesByStudent],
  (gradesByStudent): ReadonlySet<number> =>
    new Set(Object.keys(gradesByStudent).map(Number)),
);

const getFailedStudentIdRecord = (
  state: AppState,
): GradebookState['failedStudentIds'] => getLocalState(state).failedStudentIds;

// Students whose last request for grades failed.
export const getFailedStudentIds = createSelector(
  [getFailedStudentIdRecord],
  (failedStudentIds): ReadonlySet<number> =>
    new Set(Object.keys(failedStudentIds).map(Number)),
);
export const getGamificationEnabled = (
  state: AppState,
): GradebookState['gamificationEnabled'] =>
  getLocalState(state).gamificationEnabled;
export const getWeightedViewEnabled = (state: AppState): boolean =>
  getLocalState(state).weightedViewEnabled;
export const getCanManageWeights = (state: AppState): boolean =>
  getLocalState(state).canManageWeights;
export const getLevelContribution = (
  state: AppState,
): GradebookState['levelContribution'] =>
  getLocalState(state).levelContribution;
export const getCourseMaxLevel = (state: AppState): number =>
  getLocalState(state).courseMaxLevel;
export const getCapTotal = (state: AppState): boolean =>
  getLocalState(state).capTotal;
export const getUsingDefaultWeights = (state: AppState): boolean =>
  getLocalState(state).usingDefaultWeights;
export const getExternalAssessments = (
  state: AppState,
): GradebookState['assessments'] =>
  getLocalState(state).assessments.filter((a) => a.external);
