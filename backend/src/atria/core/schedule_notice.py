"""Telling a doctor that somebody changed their hours or their time off (ADR 0040).

One change is one record: a new week of hours, or time taken away or given
back. Several saved close together make one notice, so what this module mostly
does is say what is left of them: hours put back as they were, or leave added
and taken away again, are no news to anybody.

The notice names no reason for time off. An email may be read over a shoulder,
and the reason can be about somebody's health; the doctor reads it in Atria.
"""

from __future__ import annotations

import datetime as dt
from collections.abc import Iterable, Mapping, Sequence
from typing import cast

from atria.core import mail, notices, pidgin
from atria.core.notices import Notice

# The kind in the message log, and the two jobs behind it: a change was saved,
# and the wait after it is over.
SCHEDULE_CHANGED = "SCHEDULE_CHANGED"
SAVED = "SCHEDULE_CHANGE_SAVED"
TELL = "SCHEDULE_CHANGE_TELL"

HOURS = "HOURS"
TIME_OFF = "TIME_OFF"

# How long after the last change the notice goes, so that a manager working
# through a week sends one. A tenant may set its own.
DEFAULT_WAIT_MINUTES = 10

Item = dict[str, object]
Week = dict[str, dict[str, str]]


def wait_minutes(tenant: Item) -> int:
    value = tenant.get("scheduleNoticeWaitMinutes")
    return DEFAULT_WAIT_MINUTES if value is None else int(str(value))


def week_worked(hours: Iterable[Item], unit_hours: object) -> Week:
    """The week somebody works: their own hours, or the unit's when they have none."""
    own = {
        str(item["weekday"]): {"start": str(item["startTime"]), "end": str(item["endTime"])}
        for item in hours
    }
    if own:
        return own
    unit = unit_hours if isinstance(unit_hours, dict) else {}
    return {
        str(day): {"start": str(span["start"]), "end": str(span["end"])}
        for day, span in unit.items()
        if isinstance(span, dict) and span.get("start") and span.get("end")
    }


def days_changed(before: object, after: object) -> list[Item]:
    """The weekdays whose hours differ, Monday first. None is a day off."""
    was = before if isinstance(before, dict) else {}
    now = after if isinstance(after, dict) else {}
    return [
        {"weekday": day, "before": was.get(str(day)), "after": now.get(str(day))}
        for day in range(7)
        if was.get(str(day)) != now.get(str(day))
    ]


def settle(changes: Sequence[Item]) -> list[Item]:
    """What several changes come to, oldest first.

    Hours count from the first week to the last. Time off added and given back
    among these changes leaves nothing.
    """
    ordered = sorted(changes, key=lambda c: (str(c["at"]), str(c["changeId"])))
    hours = [c for c in ordered if c["what"] == HOURS]
    left: list[Item] = []
    if hours:
        days = days_changed(hours[0].get("before"), hours[-1].get("after"))
        if days:
            left.append({**hours[-1], "days": days})
    off = [c for c in ordered if c["what"] == TIME_OFF]
    added = {c["groupId"] for c in off if not c.get("givenBack")}
    undone = {c["groupId"] for c in off if c.get("givenBack")} & added
    left += [c for c in off if c["groupId"] not in undone]
    return sorted(left, key=lambda c: (str(c["at"]), str(c["changeId"])))


TEXT: dict[str, Mapping[str, object]] = {
    "en": {
        "subject": "Your schedule at {clinic} changed",
        "tag": "Schedule",
        "heading": "Your schedule changed",
        "hours": "The new hours apply from {date}. Visits already booked keep their time.",
        "off": "Patients with a visit inside time taken off are asked to choose a new time.",
        "ask": "If something looks wrong, speak to your unit manager.",
        "action": "See my hours",
        "by": "Changed by",
        "was": "{now} (was {before})",
        "span": "{start} to {end}",
        "free": "Day off",
        "dates": "{first} to {last}",
        "LEAVE": "Leave added",
        "BLOCK": "Time blocked",
        "UNAVAILABLE": "Marked unavailable",
        "LEAVE_BACK": "Leave removed",
        "BLOCK_BACK": "Time no longer blocked",
        "UNAVAILABLE_BACK": "Available again",
        "days": ("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"),
    },
    "fr": {
        "subject": "Votre emploi du temps à {clinic} a changé",
        "tag": "Emploi du temps",
        "heading": "Votre emploi du temps a changé",
        "hours": "Les nouveaux horaires s'appliquent dès le {date}. Les visites déjà réservées "
        "gardent leur heure.",
        "off": "Les patients dont la visite tombe pendant une absence sont invités à choisir une "
        "autre heure.",
        "ask": "Si quelque chose vous semble faux, parlez-en au responsable de votre unité.",
        "action": "Voir mes horaires",
        "by": "Modifié par",
        "was": "{now} (avant : {before})",
        "span": "{start} à {end}",
        "free": "Jour de repos",
        "dates": "{first} au {last}",
        "LEAVE": "Congé ajouté",
        "BLOCK": "Temps bloqué",
        "UNAVAILABLE": "Indiqué indisponible",
        "LEAVE_BACK": "Congé retiré",
        "BLOCK_BACK": "Temps débloqué",
        "UNAVAILABLE_BACK": "De nouveau disponible",
        "days": ("Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi", "Dimanche"),
    },
    "pcm": pidgin.SCHEDULE_CHANGED,
}


def _date(value: object, language: str) -> str:
    return dt.date.fromisoformat(str(value)).strftime(notices.DATE_FORMATS[language])


def _span(span: object, words: Mapping[str, object]) -> str:
    if not isinstance(span, dict):
        return str(words["free"])
    return str(words["span"]).format(start=span["start"], end=span["end"])


def _rows(entry: Item, language: str) -> list[tuple[str, str]]:
    words = TEXT[language]
    if entry["what"] == HOURS:
        names = cast(tuple[str, ...], words["days"])
        days = cast(list[Item], entry["days"])
        return [
            (
                names[int(str(day["weekday"]))],
                str(words["was"]).format(
                    now=_span(day["after"], words), before=_span(day["before"], words)
                ),
            )
            for day in days
        ]
    first, last = _date(entry["from"], language), _date(entry["to"], language)
    when = first if first == last else str(words["dates"]).format(first=first, last=last)
    if entry.get("startTime"):
        when += ", " + _span({"start": entry["startTime"], "end": entry["endTime"]}, words)
    label = f"{entry['kind']}{'_BACK' if entry.get('givenBack') else ''}"
    return [(str(words[label]), when)]


def compose(
    entries: Sequence[Item],
    *,
    names: dict[str, str],
    clinic_name: str,
    since: str,
    language: object,
    app_url: str = "",
) -> Notice:
    """The email: what changed, from when, and who changed it.

    `entries` is what `settle` left, and `since` the day the hours were saved.
    """
    chosen = notices.language_for(language)
    words = TEXT[chosen]
    rows = [row for entry in entries for row in _rows(entry, chosen)]
    who = [names.get(str(e["byPersonId"]), "") for e in entries]
    by = ", ".join(dict.fromkeys(name for name in who if name))
    if by:
        rows.append((str(words["by"]), by))
    said = []
    if any(e["what"] == HOURS for e in entries):
        said.append(str(words["hours"]).format(date=_date(since, chosen)))
    if any(e["what"] == TIME_OFF and not e.get("givenBack") for e in entries):
        said.append(str(words["off"]))
    said.append(str(words["ask"]))
    subject = str(words["subject"]).format(clinic=clinic_name)
    colon = notices.COLON[chosen]
    blocks = [mail.paragraph(line) for line in said]
    if app_url:
        blocks.append(
            mail.button(str(words["action"]), app_url.rstrip("/") + "/console/availability")
        )
    return Notice(
        kind=SCHEDULE_CHANGED,
        channel="EMAIL",
        language=chosen,
        template=f"{SCHEDULE_CHANGED.lower()}.{chosen}",
        subject=subject,
        body=f"{words['heading']}.\n\n"
        + "\n".join(f"{name}{colon}{value}" for name, value in rows)
        + "\n\n"
        + "\n".join(said)
        + "\n",
        html=mail.page(
            language=chosen,
            subject=subject,
            preheader=f"{rows[0][0]}{colon}{rows[0][1]}",
            top=mail.hero(
                tag=str(words["tag"]),
                heading=str(words["heading"]),
                lead=clinic_name,
                pairs=rows,
            ),
            body=mail.card(*blocks),
            app_url=app_url,
        ),
    )
