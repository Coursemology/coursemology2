import { produce } from 'immer';
import type {
  ExternalAssessmentNode,
  ExternalAssessmentUpdate,
  ExternalGradePayload,
  GradebookData,
  LevelContributionData,
} from 'types/course/gradebook';

import type {
  AssessmentData,
  CategoryData,
  StudentData,
  SubmissionData,
  TabData,
} from './types';

const SAVE_GRADEBOOK = 'course/gradebook/SAVE_GRADEBOOK';
const APPLY_CREATED_EXTERNAL = 'course/gradebook/APPLY_CREATED_EXTERNAL';
const UPDATE_EXTERNAL_ASSESSMENT =
  'course/gradebook/UPDATE_EXTERNAL_ASSESSMENT';
const DELETE_EXTERNAL_ASSESSMENT =
  'course/gradebook/DELETE_EXTERNAL_ASSESSMENT';
const REORDER_EXTERNAL_ASSESSMENTS =
  'course/gradebook/REORDER_EXTERNAL_ASSESSMENTS';
const SET_EXTERNAL_GRADE = 'course/gradebook/SET_EXTERNAL_GRADE';
const RESET_STUDENT_GRADES = 'course/gradebook/RESET_STUDENT_GRADES';
const REQUEST_STUDENT_GRADES = 'course/gradebook/REQUEST_STUDENT_GRADES';
const SAVE_STUDENT_GRADES = 'course/gradebook/SAVE_STUDENT_GRADES';
const FAIL_STUDENT_GRADES = 'course/gradebook/FAIL_STUDENT_GRADES';

interface GradebookState {
  categories: CategoryData[];
  tabs: TabData[];
  assessments: AssessmentData[];
  students: StudentData[];
  // External-assessment grades, which arrive with the rest of the gradebook.
  externalGrades: SubmissionData[];
  // Internal-assessment grades, loaded a few students at a time and keyed by
  // student id. A key means that student's grades have loaded; an empty list
  // means they have none.
  gradesByStudent: Record<number, SubmissionData[]>;
  // Students whose grades have been requested and haven't arrived yet.
  pendingStudentIds: Record<number, true>;
  // Students whose last request for grades failed. The visible-page requests
  // skip them, so they show an error rather than retrying on every page change.
  failedStudentIds: Record<number, true>;
  gamificationEnabled: boolean;
  weightedViewEnabled: boolean;
  canManageWeights: boolean;
  levelContribution: LevelContributionData;
  courseMaxLevel: number;
  capTotal: boolean;
  usingDefaultWeights: boolean;
}

interface SaveGradebookAction {
  type: typeof SAVE_GRADEBOOK;
  payload: GradebookData;
}

interface ApplyCreatedExternalAction {
  type: typeof APPLY_CREATED_EXTERNAL;
  payload: ExternalAssessmentNode;
}
interface UpdateExternalAssessmentAction {
  type: typeof UPDATE_EXTERNAL_ASSESSMENT;
  payload: ExternalAssessmentUpdate;
}
interface DeleteExternalAssessmentAction {
  type: typeof DELETE_EXTERNAL_ASSESSMENT;
  payload: number; // negative serialized assessment id
}
interface ReorderExternalAssessmentsAction {
  type: typeof REORDER_EXTERNAL_ASSESSMENTS;
  payload: number[]; // negative serialized assessment ids, new order
}
interface SetExternalGradeAction {
  type: typeof SET_EXTERNAL_GRADE;
  payload: ExternalGradePayload;
}
interface ResetStudentGradesAction {
  type: typeof RESET_STUDENT_GRADES;
}
interface RequestStudentGradesAction {
  type: typeof REQUEST_STUDENT_GRADES;
  payload: number[];
}
interface SaveStudentGradesAction {
  type: typeof SAVE_STUDENT_GRADES;
  payload: { studentIds: number[]; submissions: SubmissionData[] };
}
interface FailStudentGradesAction {
  type: typeof FAIL_STUDENT_GRADES;
  payload: number[];
}

const initialState: GradebookState = {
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

const reducer = produce(
  (
    draft: GradebookState,
    action:
      | SaveGradebookAction
      | ApplyCreatedExternalAction
      | UpdateExternalAssessmentAction
      | DeleteExternalAssessmentAction
      | ReorderExternalAssessmentsAction
      | SetExternalGradeAction
      | ResetStudentGradesAction
      | RequestStudentGradesAction
      | SaveStudentGradesAction
      | FailStudentGradesAction,
  ) => {
    switch (action.type) {
      // Refreshes after an import, a weights save or an external-assessment
      // change also land here. None of them changes internal grades, so the
      // loaded ones are kept; a page load clears them with RESET_STUDENT_GRADES.
      case SAVE_GRADEBOOK: {
        draft.categories = action.payload.categories;
        draft.tabs = action.payload.tabs;
        draft.assessments = action.payload.assessments;
        draft.students = action.payload.students;
        draft.externalGrades = action.payload.submissions;
        draft.gamificationEnabled = action.payload.gamificationEnabled;
        draft.weightedViewEnabled = action.payload.weightedViewEnabled;
        draft.canManageWeights = action.payload.canManageWeights;
        draft.levelContribution =
          action.payload.levelContribution ?? initialState.levelContribution;
        draft.courseMaxLevel = action.payload.courseMaxLevel ?? 0;
        draft.capTotal = action.payload.capTotal ?? false;
        draft.usingDefaultWeights = action.payload.usingDefaultWeights ?? false;
        break;
      }
      case APPLY_CREATED_EXTERNAL: {
        const { assessment, tab, category } = action.payload;
        if (!draft.categories.some((c) => c.id === category.id)) {
          draft.categories.push(category);
        }
        if (!draft.tabs.some((t) => t.id === tab.id)) {
          draft.tabs.push(tab);
        }
        if (!draft.assessments.some((a) => a.id === assessment.id)) {
          draft.assessments.push(assessment);
        }
        break;
      }
      case UPDATE_EXTERNAL_ASSESSMENT: {
        const { assessment, tab } = action.payload;
        const a = draft.assessments.find((x) => x.id === assessment.id);
        if (a) {
          a.title = assessment.title;
          a.maxGrade = assessment.maxGrade;
          a.floorAtZero = assessment.floorAtZero;
          a.capAtMaximum = assessment.capAtMaximum;
        }
        const t = draft.tabs.find((x) => x.id === tab.id);
        if (t) {
          t.title = tab.title;
          if (tab.gradebookWeight !== undefined) {
            t.gradebookWeight = tab.gradebookWeight;
          }
        }
        break;
      }
      case DELETE_EXTERNAL_ASSESSMENT: {
        const id = action.payload;
        const removed = draft.assessments.find((a) => a.id === id);
        draft.assessments = draft.assessments.filter((a) => a.id !== id);
        draft.externalGrades = draft.externalGrades.filter(
          (s) => s.assessmentId !== id,
        );
        if (
          removed &&
          !draft.assessments.some((a) => a.tabId === removed.tabId)
        ) {
          const removedTab = draft.tabs.find((t) => t.id === removed.tabId);
          draft.tabs = draft.tabs.filter((t) => t.id !== removed.tabId);
          // Drop the now-empty synthetic "External Assessments" category so its
          // header doesn't linger after the last external is deleted (the
          // backend omits it entirely once no externals remain).
          if (
            removedTab &&
            !draft.tabs.some((t) => t.categoryId === removedTab.categoryId)
          ) {
            draft.categories = draft.categories.filter(
              (c) => c.id !== removedTab.categoryId,
            );
          }
        }
        break;
      }
      case REORDER_EXTERNAL_ASSESSMENTS: {
        const payloadRank = new Map(action.payload.map((id, i) => [id, i]));
        const currentRank = new Map(
          draft.assessments.filter((a) => a.external).map((a, i) => [a.id, i]),
        );
        const rankOf = (id: number): number =>
          payloadRank.get(id) ??
          action.payload.length + (currentRank.get(id) ?? 0);
        const externalsSorted = draft.assessments
          .filter((a) => a.external)
          .sort((x, y) => (rankOf(x.id) ?? 0) - (rankOf(y.id) ?? 0));
        let ai = 0;
        draft.assessments = draft.assessments.map((a) => {
          if (!a.external) return a;
          const next = externalsSorted[ai];
          ai += 1;
          return next;
        });
        const tabRank = new Map(externalsSorted.map((a, i) => [a.tabId, i]));
        const tabsSorted = draft.tabs
          .filter((t) => tabRank.has(t.id))
          .sort((x, y) => (tabRank.get(x.id) ?? 0) - (tabRank.get(y.id) ?? 0));
        let ti = 0;
        draft.tabs = draft.tabs.map((t) => {
          if (!tabRank.has(t.id)) return t;
          const next = tabsSorted[ti];
          ti += 1;
          return next;
        });
        break;
      }
      case SET_EXTERNAL_GRADE: {
        const { studentId, assessmentId, grade } = action.payload;
        const existing = draft.externalGrades.find(
          (s) => s.studentId === studentId && s.assessmentId === assessmentId,
        );
        if (existing) existing.grade = grade;
        else draft.externalGrades.push({ studentId, assessmentId, grade });
        break;
      }
      case RESET_STUDENT_GRADES: {
        draft.gradesByStudent = {};
        draft.pendingStudentIds = {};
        draft.failedStudentIds = {};
        break;
      }
      // A request that explicitly includes failed students retries them.
      case REQUEST_STUDENT_GRADES: {
        action.payload.forEach((id) => {
          draft.pendingStudentIds[id] = true;
          delete draft.failedStudentIds[id];
        });
        break;
      }
      // Every requested student gets an entry, even with no submissions, so
      // they count as loaded. Replacing the entry makes a repeat harmless.
      case SAVE_STUDENT_GRADES: {
        const { studentIds, submissions } = action.payload;
        studentIds.forEach((id) => {
          draft.gradesByStudent[id] = [];
          delete draft.pendingStudentIds[id];
          delete draft.failedStudentIds[id];
        });
        submissions.forEach((s) => {
          (draft.gradesByStudent[s.studentId] ??= []).push(s);
        });
        break;
      }
      case FAIL_STUDENT_GRADES: {
        action.payload.forEach((id) => {
          delete draft.pendingStudentIds[id];
          draft.failedStudentIds[id] = true;
        });
        break;
      }
      default:
        break;
    }
  },
  initialState,
);

export const actions = {
  saveGradebook: (data: GradebookData): SaveGradebookAction => ({
    type: SAVE_GRADEBOOK,
    payload: data,
  }),
  applyCreatedExternal: (
    payload: ExternalAssessmentNode,
  ): ApplyCreatedExternalAction => ({ type: APPLY_CREATED_EXTERNAL, payload }),
  updateExternalAssessment: (
    payload: ExternalAssessmentUpdate,
  ): UpdateExternalAssessmentAction => ({
    type: UPDATE_EXTERNAL_ASSESSMENT,
    payload,
  }),
  deleteExternalAssessment: (id: number): DeleteExternalAssessmentAction => ({
    type: DELETE_EXTERNAL_ASSESSMENT,
    payload: id,
  }),
  reorderExternalAssessments: (
    payload: number[],
  ): ReorderExternalAssessmentsAction => ({
    type: REORDER_EXTERNAL_ASSESSMENTS,
    payload,
  }),
  setExternalGrade: (
    payload: ExternalGradePayload,
  ): SetExternalGradeAction => ({ type: SET_EXTERNAL_GRADE, payload }),
  resetStudentGrades: (): ResetStudentGradesAction => ({
    type: RESET_STUDENT_GRADES,
  }),
  requestStudentGrades: (studentIds: number[]): RequestStudentGradesAction => ({
    type: REQUEST_STUDENT_GRADES,
    payload: studentIds,
  }),
  saveStudentGrades: (
    studentIds: number[],
    submissions: SubmissionData[],
  ): SaveStudentGradesAction => ({
    type: SAVE_STUDENT_GRADES,
    payload: { studentIds, submissions },
  }),
  failStudentGrades: (studentIds: number[]): FailStudentGradesAction => ({
    type: FAIL_STUDENT_GRADES,
    payload: studentIds,
  }),
};

export default reducer;
