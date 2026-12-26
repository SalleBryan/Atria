import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { NavLink } from "react-router-dom";

/**
 * A phone's menu: the places in a floating pill, and the account in a circle
 * of its own at the end. The mark slides to the chosen place, as the side
 * menu's does on wider screens.
 */
export function BottomBar({
  label,
  places,
  at,
  account,
  children,
}: {
  label: string;
  /** How many places the pill holds, and which is chosen (-1 for none). */
  places: number;
  at: number;
  account: { to: string; label: string; face: string };
  children: ReactNode;
}) {
  const [shown, setShown] = useState(at);
  const mark = useRef<HTMLSpanElement>(null);
  // The old place is settled first, so the mark slides from there.
  useLayoutEffect(() => {
    mark.current?.getBoundingClientRect();
    setShown(at);
  }, [at]);
  return (
    <nav className="bottom-nav" aria-label={label}>
      <div className="bottom-pill" style={{ "--places": places, "--at": Math.max(shown, 0) } as CSSProperties}>
        <span ref={mark} className={`bottom-mark${at < 0 ? " bottom-mark-none" : ""}`} aria-hidden="true" />
        {children}
      </div>
      <NavLink to={account.to} className="bottom-me" aria-label={account.label}>
        <span aria-hidden="true">{account.face}</span>
      </NavLink>
    </nav>
  );
}
