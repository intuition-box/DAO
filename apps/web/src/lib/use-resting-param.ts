import { useEffect, useState } from "react";
import { useSearchParams } from "react-router";

import { useIsLeaving } from "./leaving-context";

/** How long a value rests before it goes to the address. */
const REST_MS = 300;

/** The query with a param changed. Empty, it is left out. */
const withParam = (query: URLSearchParams, name: string, value: string) => {
  const next = new URLSearchParams(query);
  if (value) next.set(name, value);
  else next.delete(name);
  return next;
};

/**
 * A param of the page's address that may change many times a second, as a
 * search does with each letter. It answers at once, and reaches the address
 * once it rests, replacing the entry in the browser's history. Back or a link
 * change it too. Empty, it is left out of the address.
 */
export function useRestingParam(
  name: string,
): [string, (next: string) => void] {
  const [params, setParams] = useSearchParams();
  const isLeaving = useIsLeaving();
  const address = params.get(name) ?? "";
  const [value, setValue] = useState(address);
  // the value last seen in the address, and the last one written there from here
  const [seen, setSeen] = useState(address);
  const [written, setWritten] = useState(address);
  if (seen !== address) {
    setSeen(address);
    // Back or a link changed it, not this page
    if (written !== address) {
      setWritten(address);
      setValue(address);
    }
  }

  useEffect(() => {
    if (value === address) return;
    let rest: ReturnType<typeof setTimeout>;
    // Back, and a page that needs nothing from the server, change the browser's
    // address before the page on the screen: it is the next one's then
    const page = window.location.pathname;
    const isHere = () => window.location.pathname === page;
    const write = () => {
      if (!isHere()) return;
      if (isLeaving.current) return wait();
      setWritten(value);
      setParams((prev) => withParam(prev, name, value), {
        replace: true,
        preventScrollReset: true,
      });
    };
    // from the start again as one presses a link: by the time it has rested,
    // the page asked for has come, or is known to be on its way
    const wait = () => {
      clearTimeout(rest);
      rest = setTimeout(write, REST_MS);
    };
    const handleClick = ({ target }: MouseEvent) => {
      if (!(target instanceof Element) || !target.closest("a[href]")) return;
      if (!isHere()) return;
      // the entry one leaves takes it at once, so that Back finds the page as
      // it was. Not through the router, which would leave for this address
      const here = new URL(window.location.href);
      here.search = withParam(here.searchParams, name, value).toString();
      window.history.replaceState(window.history.state, "", here);
      wait();
    };
    wait();
    window.addEventListener("click", handleClick, true);
    return () => {
      clearTimeout(rest);
      window.removeEventListener("click", handleClick, true);
    };
  }, [name, value, address, setParams, isLeaving]);

  return [value, setValue];
}
