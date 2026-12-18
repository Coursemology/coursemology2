import { isValidElement, ReactNode } from 'react';
import {
  createMemoryRouter,
  Navigate,
  NavigateFunction,
  Outlet,
  RouteObject,
  RouterProvider,
  useLocation,
  useNavigate,
} from 'react-router-dom';
import { act, render, screen } from '@testing-library/react';

import { MessageTranslator } from 'lib/hooks/useTranslation';

import { authenticatedRouter } from '../AuthenticatedApp';
import { ROUTER_FUTURE_FLAGS } from '../future';
import { unauthenticatedRouter } from '../UnauthenticatedApp';

// The test setup stubs `useNavigate`; these tests need the real one.
jest.mock('react-router-dom', () => jest.requireActual('react-router-dom'));

// The route builders only use the translator inside lazy routes, which never load here.
const t: MessageTranslator = () => '';

// jsdom has no Fetch API, but a data router builds a `Request` for every navigation. With no loaders or actions, it
// only reads the request's URL, method and abort signal.
class NavigationRequest {
  url: string;

  method: string;

  signal?: AbortSignal;

  constructor(url: string, init: RequestInit = {}) {
    this.url = url;
    this.method = init.method ?? 'GET';
    this.signal = init.signal ?? undefined;
  }
}

beforeAll(() => {
  globalThis.Request ??= NavigationRequest as unknown as typeof Request;
});

let navigateFromLeaf: NavigateFunction | undefined;

/**
 * Stands in for each page. It shows the URL and the route pattern the router landed on, so that a catch-all route
 * (such as the 404 page's `*`) can't pass for the intended one. It also keeps the page's own `navigate`, so a test
 * can make a relative navigation from that route's position, as the page would.
 */
const Leaf = ({ route }: { route: string }): JSX.Element => {
  navigateFromLeaf = useNavigate();
  return (
    <div data-route={route} data-testid="leaf">
      {useLocation().pathname}
    </div>
  );
};

const isNavigate = (element: ReactNode): boolean =>
  isValidElement(element) && element.type === Navigate;

const joinPaths = (parent: string, path?: string): string =>
  path ? `${parent}/${path}`.replace(/\/+/g, '/') : parent;

/**
 * Keeps each route's path, nesting and `<Navigate>` redirects, and swaps everything else (lazy pages, loaders,
 * containers) for an `<Outlet />`, or a `Leaf` on routes without children. Path resolution then runs on the real
 * route trees without loading any page. Layout splats (`*` routes with children) are left out of the patterns.
 */
const toSkeleton = (routes: RouteObject[], parent = ''): RouteObject[] =>
  routes.map((route) => {
    const isLayoutSplat = Boolean(route.children) && route.path === '*';
    const pattern = isLayoutSplat ? parent : joinPaths(parent, route.path);
    const children = route.children && toSkeleton(route.children, pattern);

    let element: ReactNode = children ? <Outlet /> : <Leaf route={pattern} />;
    if (isNavigate(route.element)) element = route.element;

    return {
      path: route.path,
      index: route.index,
      children,
      element,
    } as RouteObject;
  });

// Each case runs with `v7_relativeSplatPath` off and on: it changes relative paths inside splat (`*`) routes, and
// these navigations must resolve the same either way, as they will by default in React Router v7.
describe.each([false, true])(
  'with v7_relativeSplatPath: %s',
  (relativeSplatPath) => {
    const renderAt = (
      routes: RouteObject[],
      url: string,
    ): ReturnType<typeof createMemoryRouter> => {
      const router = createMemoryRouter(toSkeleton(routes), {
        initialEntries: [url],
        future: {
          ...ROUTER_FUTURE_FLAGS,
          v7_relativeSplatPath: relativeSplatPath,
        },
      });
      render(<RouterProvider router={router} />);
      return router;
    };

    const navigateFromLeafTo = async (to: string): Promise<void> => {
      await act(async () => {
        await navigateFromLeaf!(to);
      });
    };

    beforeEach(() => {
      navigateFromLeaf = undefined;
    });

    it('applies the flag to a splat route that captured a path', async () => {
      renderAt([{ path: 'files/*' }], '/files/a/b');
      await screen.findByTestId('leaf');

      await navigateFromLeafTo('c');

      expect(screen.getByTestId('leaf')).toHaveTextContent(
        relativeSplatPath ? '/files/a/b/c' : '/files/c',
      );
    });

    describe('redirects in the authenticated app', () => {
      it.each([
        ['/admin', '/admin/announcements', '/admin/announcements'],
        [
          '/admin/instance',
          '/admin/instance/announcements',
          '/admin/instance/announcements',
        ],
        [
          '/courses/1/marketplace/listings',
          '/courses/1/marketplace',
          '/courses/:courseId/marketplace',
        ],
        [
          '/courses/1/assessments/2/submissions/3',
          '/courses/1/assessments/2/submissions/3/edit',
          '/courses/:courseId/assessments/:assessmentId/submissions/:submissionId/edit',
        ],
        [
          '/role_requests',
          '/admin/instance/role_requests',
          '/admin/instance/role_requests',
        ],
      ])('%s lands on %s', async (from, to, route) => {
        const router = renderAt(authenticatedRouter(t), from);

        const leaf = await screen.findByTestId('leaf');
        expect(leaf).toHaveTextContent(to);
        expect(leaf).toHaveAttribute('data-route', route);
        expect(router.state.location.pathname).toBe(to);
      });
    });

    describe("navigate('completed') in the unauthenticated app", () => {
      it.each([
        ['/users/sign_up', '/users/sign_up/completed'],
        ['/users/confirmation/new', '/users/confirmation/new/completed'],
        ['/users/password/new', '/users/password/new/completed'],
      ])('from %s lands on %s', async (from, to) => {
        const router = renderAt(unauthenticatedRouter(t), from);
        const leaf = await screen.findByTestId('leaf');
        expect(leaf).toHaveAttribute('data-route', from);

        await navigateFromLeafTo('completed');

        expect(screen.getByTestId('leaf')).toHaveTextContent(to);
        expect(screen.getByTestId('leaf')).toHaveAttribute('data-route', to);
        expect(router.state.location.pathname).toBe(to);
      });
    });
  },
);
