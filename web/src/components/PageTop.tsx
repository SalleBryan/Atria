/**
 * The top of a page: its name, what the name covers, and the page's own
 * buttons, on one row (2026-12-26). Nothing here is solid blue: that is kept
 * for the one thing to do next. On a phone the search is a button that opens
 * the field under the row, so the page itself starts higher.
 */

import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";

import { useTier } from "../layout/fit";
import { PeopleSearch } from "../staff/people";
import { RippleButton } from "./controls";
import { Close, Plus, Search } from "./icons";

export function PageTop({
  title,
  under,
  search,
  add,
}: {
  title: string;
  /** What the page is showing, such as a menu of the day's sessions. */
  under?: ReactNode;
  search?: { value: string; onChange: (words: string) => void; label: string };
  add?: { text: string; run: () => void };
}) {
  const { t } = useTranslation("people");
  const phone = useTier() === "mobile";
  const [open, setOpen] = useState(false);
  const searching = open || !!search?.value;

  if (!phone)
    return (
      <header className="desk-bar">
        <h1>{title}</h1>
        {under}
        {search ? <PeopleSearch {...search} /> : <span className="desk-gap" />}
        {add && (
          <RippleButton className="top-do" onClick={add.run}>
            <Plus size={18} />
            {add.text}
          </RippleButton>
        )}
      </header>
    );
  return (
    <header className="top">
      <div className="top-name">
        <h1>{title}</h1>
        {under}
      </div>
      {search && (
        <RippleButton
          className="top-button"
          aria-expanded={searching}
          aria-label={searching ? t("closeSearch") : search.label}
          onClick={() => {
            if (searching) search.onChange("");
            setOpen(!searching);
          }}
        >
          {searching ? <Close size={20} /> : <Search size={22} />}
        </RippleButton>
      )}
      {add && (
        <RippleButton className="top-button top-add" aria-label={add.text} onClick={add.run}>
          <Plus size={22} />
        </RippleButton>
      )}
      {search && searching && <PeopleSearch {...search} focus />}
    </header>
  );
}
