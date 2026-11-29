import {
  FC,
  useCallback,
  useEffect,
  useMemo,
  useState,
  useTransition,
} from 'react';
import { defineMessages } from 'react-intl';
import { useParams, useSearchParams } from 'react-router-dom';
import { PeopleAlt } from '@mui/icons-material';
import { Tab, Tabs, Typography } from '@mui/material';

import Page from 'lib/components/core/layouts/Page';
import LoadingIndicator from 'lib/components/core/LoadingIndicator';
import { useAppDispatch, useAppSelector } from 'lib/hooks/store';
import toast from 'lib/hooks/toast';
import useTranslation from 'lib/hooks/useTranslation';

import { useCourseContext } from '../../../container/CourseLoader';
import GradebookTable from '../../components/GradebookTable';
import GradeLinkHint from '../../components/GradeLinkHint';
import ImportCsvButton from '../../components/import/ImportCsvButton';
import GradebookSettingsButton from '../../components/manage/GradebookSettingsButton';
import OutOfRangeAlert from '../../components/OutOfRangeAlert';
import WeightedGradebookTable from '../../components/WeightedGradebookTable';
import WeightedViewHint from '../../components/WeightedViewHint';
import fetchGradebook, { fetchStudentGrades } from '../../operations';
import { outOfRangeSummary } from '../../outOfRange';
import {
  getAssessments,
  getCanManageWeights,
  getCapTotal,
  getCategories,
  getCourseMaxLevel,
  getFailedStudentIds,
  getGamificationEnabled,
  getLevelContribution,
  getLoadedStudentIds,
  getStudents,
  getSubmissions,
  getTabs,
  getUsingDefaultWeights,
  getWeightedViewEnabled,
} from '../../selectors';
import gradebookTranslations from '../../translations';

const translations = defineMessages({
  gradebook: {
    id: 'course.gradebook.GradebookIndex.gradebook',
    defaultMessage: 'Gradebook',
  },
  fetchFailure: {
    id: 'course.gradebook.GradebookIndex.fetchFailure',
    defaultMessage: 'Failed to retrieve Gradebook.',
  },
  noStudents: {
    id: 'course.gradebook.GradebookIndex.noStudents',
    defaultMessage: 'No students enrolled yet',
  },
  noStudentsHint: {
    id: 'course.gradebook.GradebookIndex.noStudentsHint',
    defaultMessage: 'Grades will appear here once students join the course.',
  },
  allAssessments: {
    id: 'course.gradebook.GradebookIndex.allAssessments',
    defaultMessage: 'All Assessments',
  },
  byWeight: {
    id: 'course.gradebook.GradebookIndex.byWeight',
    defaultMessage: 'Weighted Total',
  },
});

const GradebookIndex: FC = () => {
  const { t } = useTranslation();
  const dispatch = useAppDispatch();
  const { courseTitle } = useCourseContext();
  const { courseId: courseIdParam } = useParams();
  const courseId = parseInt(courseIdParam!, 10);
  const [searchParams, setSearchParams] = useSearchParams();
  const [isLoading, setIsLoading] = useState(true);
  const [viewMode, setViewMode] = useState<'all' | 'weighted'>(
    searchParams.get('view') === 'weighted' ? 'weighted' : 'all',
  );
  const [isPending, startTransition] = useTransition();

  const assessments = useAppSelector(getAssessments);
  const categories = useAppSelector(getCategories);
  const tabs = useAppSelector(getTabs);
  const students = useAppSelector(getStudents);
  const submissions = useAppSelector(getSubmissions);
  const loadedStudentIds = useAppSelector(getLoadedStudentIds);
  const failedStudentIds = useAppSelector(getFailedStudentIds);
  const gamificationEnabled = useAppSelector(getGamificationEnabled);
  const weightedViewEnabled = useAppSelector(getWeightedViewEnabled);
  const canManageWeights = useAppSelector(getCanManageWeights);
  const courseMaxLevel = useAppSelector(getCourseMaxLevel);
  const levelContribution = useAppSelector(getLevelContribution);
  const capTotal = useAppSelector(getCapTotal);
  const usingDefaultWeights = useAppSelector(getUsingDefaultWeights);

  // The tables ask for the students they show. Student names render straight
  // away; grades fill in as they arrive.
  const requestGrades = useCallback(
    (studentIds: number[]): void => {
      dispatch(fetchStudentGrades(studentIds)).catch(() =>
        toast.error(t(gradebookTranslations.gradesFetchFailure)),
      );
    },
    [dispatch, t],
  );

  // An export retries students whose earlier request failed. The tables report
  // its outcome themselves, so failures aren't toasted here.
  const loadGradesForExport = useCallback(
    (studentIds: number[]): Promise<void> =>
      dispatch(fetchStudentGrades(studentIds, { retryFailed: true })),
    [dispatch],
  );

  const rangeSummary = useMemo(
    () => outOfRangeSummary(assessments, submissions),
    [assessments, submissions],
  );

  // Top-level toolbar actions: import CSV + the ⚙ Gradebook settings gear. The
  // gear hosts weights (when weighted) and external-assessment management. Gated
  // on manage-weights permission and sized to match the host toolbar.
  const renderToolbarActions = (
    size?: 'small' | 'medium',
  ): JSX.Element | undefined =>
    canManageWeights ? (
      <>
        <ImportCsvButton
          size={size}
          weightedViewEnabled={weightedViewEnabled}
        />
        <GradebookSettingsButton
          assessments={assessments}
          capTotal={capTotal}
          categories={categories}
          courseMaxLevel={courseMaxLevel}
          gamificationEnabled={gamificationEnabled}
          levelContribution={levelContribution}
          size={size}
          students={students}
          tabs={tabs}
          usingDefaultWeights={usingDefaultWeights}
          weightedViewEnabled={weightedViewEnabled}
        />
      </>
    ) : undefined;

  useEffect(() => {
    dispatch(fetchGradebook())
      .finally(() => setIsLoading(false))
      .catch(() => toast.error(t(translations.fetchFailure)));
  }, [dispatch]);

  let content: JSX.Element;
  if (isLoading) {
    content = <LoadingIndicator />;
  } else if (students.length === 0) {
    content = (
      <div className="flex h-64 flex-col items-center justify-center gap-2">
        <PeopleAlt className="text-neutral-300" sx={{ fontSize: 48 }} />
        <Typography color="text.secondary" variant="h6">
          {t(translations.noStudents)}
        </Typography>
        <Typography color="text.disabled" variant="body2">
          {t(translations.noStudentsHint)}
        </Typography>
      </div>
    );
  } else if (weightedViewEnabled && viewMode === 'weighted') {
    content = (
      <WeightedGradebookTable
        assessments={assessments}
        canManageWeights={canManageWeights}
        capTotal={capTotal}
        categories={categories}
        courseId={courseId}
        courseMaxLevel={courseMaxLevel}
        courseTitle={courseTitle}
        failedStudentIds={failedStudentIds}
        gamificationEnabled={gamificationEnabled}
        levelContribution={levelContribution}
        loadedStudentIds={loadedStudentIds}
        onLoadGradesForExport={loadGradesForExport}
        onRequestGrades={requestGrades}
        students={students}
        submissions={submissions}
        tabs={tabs}
        toolbarAction={renderToolbarActions('small')}
        usingDefaultWeights={usingDefaultWeights}
      />
    );
  } else {
    content = (
      <GradebookTable
        assessments={assessments}
        categories={categories}
        courseId={courseId}
        courseTitle={courseTitle}
        failedStudentIds={failedStudentIds}
        gamificationEnabled={gamificationEnabled}
        loadedStudentIds={loadedStudentIds}
        onLoadGradesForExport={loadGradesForExport}
        onRequestGrades={requestGrades}
        students={students}
        submissions={submissions}
        tabs={tabs}
        toolbarAction={renderToolbarActions()}
        weightedViewEnabled={weightedViewEnabled}
      />
    );
  }

  return (
    <Page title={t(translations.gradebook)} unpadded>
      {!isLoading && canManageWeights && !weightedViewEnabled && (
        <WeightedViewHint courseId={courseId} />
      )}
      {weightedViewEnabled && !isLoading && students.length > 0 && (
        <Tabs
          className="border-only-b-neutral-200"
          onChange={(_, v: 'all' | 'weighted') =>
            startTransition(() => {
              setViewMode(v);
              setSearchParams(v === 'weighted' ? { view: 'weighted' } : {});
            })
          }
          TabIndicatorProps={{ style: { height: 2 } }}
          value={viewMode}
        >
          <Tab label={t(translations.allAssessments)} value="all" />
          <Tab label={t(translations.byWeight)} value="weighted" />
        </Tabs>
      )}
      {!isLoading &&
        students.length > 0 &&
        !(weightedViewEnabled && viewMode === 'weighted') && <GradeLinkHint />}
      {!isLoading && students.length > 0 && (
        <OutOfRangeAlert
          assessmentNames={rangeSummary.assessmentNames}
          gradeCount={rangeSummary.gradeCount}
          weightedViewEnabled={weightedViewEnabled}
        />
      )}
      <div className="relative">
        {isPending && (
          <div className="pointer-events-none absolute inset-x-0 top-4 z-10 flex justify-center">
            <LoadingIndicator.Delayed bare delayedForMS={150} size={32} />
          </div>
        )}
        <div
          className={
            isPending
              ? 'pointer-events-none opacity-50 transition-opacity'
              : 'transition-opacity'
          }
        >
          {content}
        </div>
      </div>
    </Page>
  );
};

export default GradebookIndex;
