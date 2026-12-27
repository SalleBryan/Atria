import { useEffect, useState } from "react";

/** How long to wait before another code can be asked for, in seconds. */
export const RESEND_AFTER = 60;

/** Seconds left, counting down, and what starts it again. */
export function useCountdown(from: number) {
  const [left, setLeft] = useState(from);
  useEffect(() => {
    if (left <= 0) return;
    const timer = window.setTimeout(() => setLeft(left - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [left]);
  const time = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
  return { left, time, restart: (seconds = RESEND_AFTER) => setLeft(seconds) };
}
