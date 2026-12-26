import {
  createBrowserRouter,
  Link,
  MemoryRouter,
  Outlet,
  RouterProvider,
  useLocation,
  useNavigate,
} from "react-router";

import {
  act,
  fireEvent,
  render as renderPage,
  renderHook,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Leaving } from "./leaving";
import { useRestingParam } from "./use-resting-param";

const render = (at: string) =>
  renderHook(
    () => ({
      param: useRestingParam("peek"),
      query: useLocation().search,
      navigate: useNavigate(),
    }),
    {
      wrapper: ({ children }) => (
        <MemoryRouter initialEntries={["/", at]} initialIndex={1}>
          {children}
        </MemoryRouter>
      ),
    },
  );
const rest = () => act(() => void vi.advanceTimersByTime(300));

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe("useRestingParam", () => {
  it("answers at once, and changes the address once it rests, the rest of it kept", () => {
    const { result } = render("/quests?stage=proposed");
    act(() => result.current.param[1]("0x1"));
    act(() => result.current.param[1]("0x2"));
    expect(result.current.param[0]).toBe("0x2");
    expect(result.current.query).toBe("?stage=proposed");
    rest();
    expect(result.current.query).toBe("?stage=proposed&peek=0x2");
  });

  it("leaves the address once it is empty, with nothing added to the history", () => {
    const { result } = render("/quests?peek=0x1");
    expect(result.current.param[0]).toBe("0x1");
    act(() => result.current.param[1](""));
    rest();
    expect(result.current.query).toBe("");
    act(() => void result.current.navigate(-1));
    expect(result.current.query).toBe("");
  });

  it("follows a link that changes it, over what waited to be written", () => {
    const { result } = render("/quests?peek=0x1");
    act(() => result.current.param[1]("0x2"));
    act(() => void result.current.navigate("/quests?peek=0x3"));
    expect(result.current.param[0]).toBe("0x3");
    rest();
    expect(result.current.query).toBe("?peek=0x3");
  });
});

describe("A page one leaves before its param rests", () => {
  /** A page whose address has a peek, with links to one that asks the server, and to one that doesn't. */
  function List() {
    const [peek, setPeek] = useRestingParam("peek");
    return (
      <>
        <p>peeks at {peek || "nothing"}</p>
        <button onClick={() => setPeek("b")}>Look at b</button>
        <button onClick={() => setPeek("")}>Close</button>
        <Link to="/slow">Slow</Link>
        <Link to="/quick">Quick</Link>
      </>
    );
  }
  let router: ReturnType<typeof createBrowserRouter>;
  const open = (at: string, { before = "/before", isTold = true } = {}) => {
    window.history.replaceState(null, "", before);
    window.history.pushState(null, "", at);
    router = createBrowserRouter([
      {
        element: isTold ? (
          <Leaving>
            <Outlet />
          </Leaving>
        ) : (
          <Outlet />
        ),
        children: [
          { path: "/before", element: <p>before</p> },
          { path: "/list", element: <List /> },
          { path: "/quick", element: <p>quick</p> },
          {
            path: "/slow",
            loader: () => new Promise((r) => setTimeout(() => r(null), 900)),
            element: <p>slow</p>,
          },
        ],
      },
    ]);
    renderPage(<RouterProvider router={router} />);
  };
  const pass = (ms: number) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  const click = (name: string) =>
    fireEvent.click(screen.getByText(name, { exact: true }));
  const at = () =>
    router.state.location.pathname + router.state.location.search;
  /** jsdom goes back in a task of its own. */
  const back = async () => {
    act(() => window.history.back());
    await pass(1000);
  };
  afterEach(() => router.dispose());

  it("lets the next page come, however long it takes, and Back finds what one last asked for", async () => {
    open("/list?peek=a");
    click("Look at b");
    await pass(150);
    click("Slow");
    await pass(2000);
    expect(screen.getByText("slow")).toBeTruthy();
    expect(at()).toBe("/slow");
    await back();
    expect(at()).toBe("/list?peek=b");
    expect(screen.getByText("peeks at b")).toBeTruthy();
  });

  it("writes nothing in the address of a page that comes at once", async () => {
    open("/list?peek=a");
    click("Look at b");
    await pass(150);
    click("Quick");
    await pass(2000);
    expect(at()).toBe("/quick");
    await back();
    expect(at()).toBe("/list?peek=b");
  });

  it("doesn't write over the page Back returns to", async () => {
    open("/list?peek=a");
    click("Close");
    await pass(150);
    await back();
    expect(at()).toBe("/before");
    expect(window.location.search).toBe("");
  });

  it("leaves the page Back returns to alone before anything says that it is on its way", async () => {
    open("/list?peek=a", { before: "/slow", isTold: false });
    click("Close");
    await pass(150);
    // the browser is on it already, and it takes 900 ms to come
    await back();
    expect(at()).toBe("/slow");
    expect(screen.getByText("slow")).toBeTruthy();
  });

  it("reaches the address after all when one stays", async () => {
    open("/list?peek=a");
    click("Look at b");
    click("Slow");
    await pass(500);
    // called off before it came
    await act(() => router.navigate("/list?peek=a", { replace: true }));
    await pass(1000);
    expect(at()).toBe("/list?peek=b");
  });
});
