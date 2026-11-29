export const STUDENT_INFO_COL_IDS = ['name', 'email', 'externalId'] as const;
export type StudentInfoColId = (typeof STUDENT_INFO_COL_IDS)[number];

export const GAMIFICATION_COL_IDS = ['level', 'totalXp'] as const;

/** Rows per page on first load. Smaller than the usual table default, since
 *  each row has a cell per assessment and a page is drawn all at once. */
export const GRADEBOOK_ROWS_PER_PAGE = 50;
export type GamificationColId = (typeof GAMIFICATION_COL_IDS)[number];

/** Synthetic category id for external assessments (mirrors backend
 *  Course::ExternalAssessment::SYNTHETIC_CATEGORY_ID). */
export const EXTERNAL_CATEGORY_ID = -1;
