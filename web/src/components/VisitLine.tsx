/** The visit a pop-up is about, in one line: its day, who it is with and when. */

import type { ReactNode } from "react";

import { clock } from "../patient/data";
import { monthTile } from "../patient/homeText";

export function DateTile({ instant, lng }: { instant: string; lng: string }) {
  return (
    <span className="care-date" aria-hidden="true">
      <span>{monthTile(instant, lng)}</span>
      <span>{clock.date(instant)}</span>
    </span>
  );
}

export function VisitLine({ instant, lng, name, children }: { instant: string; lng: string; name: string; children: ReactNode }) {
  return (
    <div className="visit-line">
      <DateTile instant={instant} lng={lng} />
      <span className="care-row-text">
        <span className="care-row-name">{name}</span>
        <span className="care-row-sub">{children}</span>
      </span>
    </div>
  );
}
