import ErrorOutline from '@mui/icons-material/ErrorOutline';
import { Tooltip } from '@mui/material';

import LoadingIndicator from 'lib/components/core/LoadingIndicator';
import useTranslation from 'lib/hooks/useTranslation';

import translations from '../translations';

const LOADING_INDICATOR_SIZE = 16;

// Stands in for a grade whose student's grades haven't loaded: a loading
// indicator while they're on their way, or an error icon if the request failed.
// Never "—", which means "no graded submission".
const UnloadedGrade = ({ failed }: { failed: boolean }): JSX.Element => {
  const { t } = useTranslation();

  if (!failed) return <LoadingIndicator bare size={LOADING_INDICATOR_SIZE} />;

  const message = t(translations.gradesFetchFailure);
  return (
    <Tooltip title={message}>
      <ErrorOutline aria-label={message} color="error" fontSize="small" />
    </Tooltip>
  );
};

export default UnloadedGrade;
