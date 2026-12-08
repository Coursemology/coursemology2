import { createMockAdapter } from 'mocks/axiosMock';
import { fireEvent, render, screen, waitFor, within } from 'test-utils';
import { KoditsuInviteeData } from 'types/course/assessment/assessments';

import CourseAPI from 'api/course';

import InviteToKoditsuPrompt from '../prompts/InviteToKoditsuPrompt';

const mock = createMockAdapter(CourseAPI.assessment.assessments.client);
beforeEach(() => mock.reset());

const INVITEES_URL = /\/assessments\/1\/koditsu_invitees$/;
const INVITE_URL = /\/assessments\/1\/invite_to_koditsu$/;

const invitees: KoditsuInviteeData[] = [
  { id: 11, name: 'Alice', email: 'alice@example.org', groups: ['Group A'] },
  { id: 12, name: 'Bob', email: 'bob@example.org', groups: [] },
  {
    id: 13,
    name: 'Carol',
    email: 'carol@example.org',
    groups: ['Group A', 'Group B'],
  },
];

const renderPrompt = async (onClose = jest.fn()): Promise<void> => {
  render(<InviteToKoditsuPrompt assessmentId={1} onClose={onClose} open />);
  await screen.findByText('Alice');
};

const checkboxOf = (name: string): HTMLElement =>
  within(screen.getByText(name).closest('tr')!).getByRole('checkbox');

const inviteButton = (): HTMLElement =>
  screen.getByRole('button', { name: /^Invite \(\d+\)$/ });

describe('<InviteToKoditsuPrompt />', () => {
  beforeEach(() => {
    mock.onGet(INVITEES_URL).reply(200, { invitees });
  });

  it('lists every student with their email and groups, all selected', async () => {
    await renderPrompt();

    expect(screen.getByText('carol@example.org')).toBeVisible();
    expect(screen.getAllByText('Group A')).toHaveLength(2);
    ['Alice', 'Bob', 'Carol'].forEach((name) =>
      expect(checkboxOf(name)).toBeChecked(),
    );
    expect(inviteButton()).toHaveTextContent('Invite (3)');
    expect(
      screen.getByText(/Course staff are always invited/),
    ).toBeInTheDocument();
  });

  it('keeps the search bar while students are selected', async () => {
    await renderPrompt();

    expect(
      screen.getByPlaceholderText('Search by name or email'),
    ).toBeVisible();
  });

  it('invites only the selected students', async () => {
    mock.onPost(INVITE_URL).reply(200);
    const onClose = jest.fn();
    await renderPrompt(onClose);

    fireEvent.click(checkboxOf('Bob'));
    await waitFor(() => expect(inviteButton()).toHaveTextContent('Invite (2)'));

    fireEvent.click(inviteButton());

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    const request = mock.history.post.find((r) => INVITE_URL.test(r.url!));
    expect(JSON.parse(request!.data)).toEqual({ course_user_ids: [11, 13] });
  });

  it('cannot invite with no student selected', async () => {
    await renderPrompt();

    ['Alice', 'Bob', 'Carol'].forEach((name) =>
      fireEvent.click(checkboxOf(name)),
    );

    await waitFor(() => expect(inviteButton()).toHaveTextContent('Invite (0)'));
    expect(inviteButton()).toBeDisabled();
  });

  it('stays open when the invitation fails', async () => {
    mock.onPost(INVITE_URL).reply(400);
    const onClose = jest.fn();
    await renderPrompt(onClose);

    fireEvent.click(inviteButton());

    await waitFor(() =>
      expect(mock.history.post.some((r) => INVITE_URL.test(r.url!))).toBe(true),
    );
    await waitFor(() => expect(inviteButton()).toBeEnabled());
    expect(onClose).not.toHaveBeenCalled();
  });
});
