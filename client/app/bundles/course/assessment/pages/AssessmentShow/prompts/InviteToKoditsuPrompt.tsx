import { useEffect, useState } from 'react';
import { Typography } from '@mui/material';
import { KoditsuInviteeData } from 'types/course/assessment/assessments';

import Prompt, { PromptText } from 'lib/components/core/dialogs/Prompt';
import LoadingIndicator from 'lib/components/core/LoadingIndicator';
import Table, { ColumnTemplate } from 'lib/components/table';
import { DEFAULT_TABLE_ROWS_PER_PAGE } from 'lib/constants/sharedConstants';
import toast from 'lib/hooks/toast';
import useTranslation from 'lib/hooks/useTranslation';
import tableTranslations from 'lib/translations/table';

import {
  fetchKoditsuInvitees,
  inviteToKoditsu,
} from '../../../operations/assessments';
import translations from '../../../translations';

interface InviteToKoditsuPromptProps {
  assessmentId: number;
  open: boolean;
  onClose: () => void;
}

const InviteToKoditsuPrompt = (
  props: InviteToKoditsuPromptProps,
): JSX.Element => {
  const { assessmentId, open, onClose } = props;
  const { t } = useTranslation();

  const [invitees, setInvitees] = useState<KoditsuInviteeData[]>();
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [inviting, setInviting] = useState(false);

  // Fetched afresh on every opening, so that the table, and its selection of every student, starts over.
  useEffect(() => {
    if (!open) return undefined;

    let ignore = false;
    setInvitees(undefined);
    setSelectedIds([]);

    fetchKoditsuInvitees(assessmentId)
      .then((data) => {
        if (!ignore) setInvitees(data);
      })
      .catch(() => {
        if (ignore) return;

        toast.error(t(translations.fetchKoditsuInviteesFailure));
        onClose();
      });

    return (): void => {
      ignore = true;
    };
  }, [open, assessmentId]);

  const handleInvite = (): void => {
    setInviting(true);

    toast
      .promise(
        inviteToKoditsu(
          assessmentId,
          selectedIds.map((id) => parseInt(id, 10)),
        ),
        {
          pending: t(translations.invitingUserToKoditsu),
          success: t(translations.invitingUserToKoditsuSuccess),
        },
      )
      .then(onClose)
      .catch(() => {
        toast.error(t(translations.invitingUserToKoditsuFailure));
      })
      .finally(() => setInviting(false));
  };

  const columns: ColumnTemplate<KoditsuInviteeData>[] = [
    {
      of: 'name',
      title: t(tableTranslations.name),
      sortable: true,
      searchable: true,
      cell: (invitee) => invitee.name,
    },
    {
      of: 'email',
      title: t(tableTranslations.email),
      sortable: true,
      searchable: true,
      cell: (invitee) => invitee.email,
    },
    {
      of: 'groups',
      title: t(tableTranslations.groups),
      sortable: true,
      filterable: true,
      filterProps: {
        getValue: (invitee) => invitee.groups,
        shouldInclude: (invitee, filterValue?: string[]): boolean => {
          if (!filterValue?.length) return true;

          const filterSet = new Set(filterValue);
          return invitee.groups.some((group) => filterSet.has(group));
        },
      },
      cell: (invitee) => (
        <ul className="m-0 list-none p-0">
          {invitee.groups.map((group) => (
            <Typography key={group} component="li" variant="body2">
              {group}
            </Typography>
          ))}
        </ul>
      ),
      sortProps: {
        sort: (a, b) => a.groups.join(';').localeCompare(b.groups.join(';')),
      },
    },
  ];

  const renderInvitees = (): JSX.Element => {
    if (!invitees) return <LoadingIndicator />;

    if (!invitees.length)
      return (
        <PromptText>{t(translations.noStudentsToInviteToKoditsu)}</PromptText>
      );

    return (
      <Table
        columns={columns}
        data={invitees}
        getRowClassName={(invitee): string => `invitee_${invitee.id}`}
        getRowEqualityData={(invitee): KoditsuInviteeData => invitee}
        getRowId={(invitee): string => invitee.id.toString()}
        indexing={{
          rowSelectable: true,
          initiallySelected: () => true,
          onSelectionChange: setSelectedIds,
        }}
        pagination={{
          rowsPerPage: [DEFAULT_TABLE_ROWS_PER_PAGE],
          showAllRows: true,
        }}
        search={{ searchPlaceholder: t(translations.searchKoditsuInvitees) }}
        toolbar={{ show: true, keepNative: true }}
      />
    );
  };

  return (
    <Prompt
      disabled={inviting}
      maxWidth="md"
      onClickPrimary={handleInvite}
      onClose={onClose}
      open={open}
      primaryDisabled={inviting || !invitees || selectedIds.length === 0}
      primaryLabel={t(translations.inviteNStudentsToKoditsu, {
        n: selectedIds.length,
      })}
      title={t(translations.inviteToKoditsu)}
    >
      <PromptText className="mb-4">
        {t(translations.inviteToKoditsuHint)}
      </PromptText>

      {renderInvitees()}
    </Prompt>
  );
};

export default InviteToKoditsuPrompt;
