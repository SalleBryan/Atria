/**
 * The top of a page: its name, what the name covers, and the page's own
 * buttons, on one row (2026-12-26). Nothing here is solid blue: that is kept
 * for the one thing to do next. On a phone the search is a button that opens
 * the field under the row, so the page itself starts higher.
 */

import { type ReactNode, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";

import { useTier } from "../layout/fit";
import { PeopleSearch } from "../staff/people";
import { RippleButton } from "./controls";
import { ArrowLeft, Close, Plus, Search } from "./icons";

export function PageTop({
  back,
  title,
  pick,
  under,
  wide = false,
  search,
  tools,
  add,
}: {
  /** Where a page opened from another one goes back to. */
  back?: { to: string; text: string };
  title: string;
  /** The title as a menu, where it says whose page this is and another can be chosen. */
  pick?: ReactNode;
  /** What the page is showing, such as a menu of the day's sessions. */
  under?: ReactNode;
  /** On a phone, whether that takes the width under the buttons too. */
  wide?: boolean;
  search?: {
    value: string;
    onChange: (words: string) => void;
    label: string;
    /** The page's own field, where it does more than search, such as offering doctors. */
    field?: ReactNode;
  };
  /** The page's other buttons, between the search and adding. */
  tools?: ReactNode;
  /** Something new: done here, or on a page of its own. */
  add?: { text: string; run: () => void } | { text: string; to: string };
}) {
  const { t } = useTranslation("people");
  const phone = useTier() === "mobile";
  const [open, setOpen] = useState(false);
  const searching = open || !!search?.value;
  const top = useRef<HTMLElement>(null);
  useEffect(() => {
    if (open) top.current?.querySelector("input")?.focus();
  }, [open]);
  const addButton = (look: string, words: ReactNode) =>
    add &&
    ("to" in add ? (
      <Link className={look} aria-label={add.text} to={add.to}>
        {words}
      </Link>
    ) : (
      <RippleButton className={look} aria-label={add.text} onClick={add.run}>
        {words}
      </RippleButton>
    ));

  const backButton = back && (
    <Link className="icon-button top-back" to={back.to} aria-label={back.text}>
      <ArrowLeft size={20} />
    </Link>
  );

  if (!phone)
    return (
      <header className="desk-bar">
        {backButton}
        <h1>{pick || title}</h1>
        {under}
        {search ? (search.field ?? <PeopleSearch {...search} />) : <span className="desk-gap" />}
        {tools}
        {addButton(
          "top-do",
          <>
            <Plus size={18} />
            {add?.text}
          </>,
        )}
      </header>
    );
  return (
    <header className="top" ref={top}>
      {backButton}
      <div className="top-name">
        <h1>{pick || title}</h1>
        {!wide && under}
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
      {tools}
      {addButton("top-button top-add", <Plus size={22} />)}
      {wide && <div className="top-wide">{under}</div>}
      {search && searching && (search.field ?? <PeopleSearch {...search} focus />)}
    </header>
  );
}
