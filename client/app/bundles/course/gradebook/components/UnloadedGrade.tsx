import ErrorOutline from '@mui/icons-material/ErrorOutline';
import { CircularProgress, Tooltip } from '@mui/material';

import useTranslation from 'lib/hooks/useTranslation';

import translations from '../translations';

const LOADING_INDICATOR_SIZE = 16;

// Stands in for a grade whose student's grades haven't loaded: a loading
// indicator while they're on their way, or an error icon if the request failed.
// Never "—", which means "no graded submission".
const UnloadedGrade = ({ failed }: { failed: boolean }): JSX.Element => {
  const { t } = useTranslation();

  // A page can show thousands of these at once. `disableShrink` leaves only the
  // rotation, which the browser animates off the main thread; the default
  // growing arc is restyled and repainted on it every frame.
  if (!failed)
    return <CircularProgress disableShrink size={LOADING_INDICATOR_SIZE} />;

  const message = t(translations.gradesFetchFailure);
  return (
    <Tooltip title={message}>
      <ErrorOutline aria-label={message} color="error" fontSize="small" />
    </Tooltip>
  );
};

export default UnloadedGrade;
