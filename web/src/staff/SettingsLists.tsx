/**
 * Hospital settings: what the hospital offers. Its units, the visit types they
 * offer and what those cost, each a card of its own that opens for changes.
 */

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";

import { api, ApiError } from "../api/client";
import { type CountryCode, HOME_COUNTRY, nationalInput, normalisePhone } from "../auth/phone";
import { Checkbox, Field, Notice, RippleButton } from "../components/controls";
import { EmptyState } from "../components/EmptyState";
import { Building, ChevronRight, Clock, Close, Pencil, Pin, Plus, Shield, Sliders, Star, Trash } from "../components/icons";
import { LoadingIndicator } from "../components/LoadingIndicator";
import { PAGE_ROWS, Pager, usePages } from "../components/Pager";
import { PhoneField } from "../components/PhoneField";
import { SelectMenu } from "../components/Pickers";
import { Ask } from "../components/Sheet";
import { useTouched } from "../components/useTouched";
import { daysOf, timeOptions, type Week, weekFrom } from "../components/WeekHours";
import { sentence } from "./labels";
import {
  CHOICES,
  type FeeBand,
  feeSurprise,
  feeTyped,
  type Line,
  LINES,
  MAX_FEE,
  MAX_SERVICES,
  NEW_TYPE,
  NEW_UNIT_HOURS,
  type Overview,
  typesInOrder,
  type Unit,
  type VisitType,
} from "./settingsData";
import { AddButton, Area, choices, FormSheet, Pick, Segments, Switch, useEditing, useWords } from "./settingsParts";

interface ListProps {
  found: Overview;
  onSaved: (message: string) => void;
}
interface EditProps {
  onClose: () => void;
  onDone: (message: string) => void;
}

/** Turns pages only once there is more than one. */
function Pages({ pages }: { pages: ReturnType<typeof usePages<unknown>> }) {
  if (pages.pages < 2) return null;
  const { first, last, total, page, previous, next } = pages;
  return <Pager first={first} last={last} total={total} page={page} pages={pages.pages} onPrevious={previous} onNext={next} />;
}

/* --------------------------------------------------------------- units */

/** Opening hours count the week from Monday. */
const weekday = () => String((new Date().getUTCDay() + 6) % 7);

export function UnitsSection({ found, onSaved }: ListProps) {
  const { t } = useTranslation("settings");
  const [editing, edit] = useEditing();
  const [deleting, setDeleting] = useState<Unit | null>(null);
  const pages = usePages(found.clinics, PAGE_ROWS, "units");
  const chosen = found.clinics.find((unit) => unit.clinicId === editing);
  const dialog = (chosen || editing === "new") && (
    <UnitDialog
      key={editing}
      unit={chosen ?? null}
      onClose={() => edit(null)}
      onDone={(message) => {
        edit(null);
        onSaved(message);
      }}
    />
  );
  if (!found.clinics.length)
    return (
      <>
        <EmptyState icon={Building} title={t("units.none")} body={t("units.noneBody")}>
          <RippleButton className="account-change" onClick={() => edit("new")}>
            {t("units.addFirst")}
          </RippleButton>
        </EmptyState>
        {dialog}
      </>
    );
  return (
    <>
      <div className="set-top">
        <p>{t("units.lede")}</p>
        <AddButton onClick={() => edit("new")}>{t("units.add")}</AddButton>
      </div>
      <ul className="set-cards" aria-label={t("sections.units")}>
        {pages.shown.map((unit) => {
          const open = unit.openingHours?.[weekday()];
          return (
            <li key={unit.clinicId} className="set-card set-card-two">
              <RippleButton className="set-card-open" aria-label={t("change", { name: unit.name })} onClick={() => edit(unit.clinicId)}>
                <span className="unit-face" aria-hidden="true">
                  <Building size={20} />
                </span>
                <span className="set-card-name">
                  <b>{unit.name}</b>
                  <span>{unit.description || t("units.noDescription")}</span>
                </span>
                <span className="set-card-facts">
                  <span>{open ? t("units.today", { from: open.start, to: open.end }) : t("units.closedToday")}</span>
                  <span>{t("units.days", { count: Object.keys(unit.openingHours ?? {}).length })}</span>
                  <span>{unit.services?.length ? t("units.services", { count: unit.services.length }) : t("units.noServices")}</span>
                </span>
              </RippleButton>
              <RippleButton className="set-bin" aria-label={t("units.remove", { name: unit.name })} onClick={() => setDeleting(unit)}>
                <Trash size={18} />
              </RippleButton>
            </li>
          );
        })}
      </ul>
      <Pages pages={pages} />
      <Link className="unit-week" to="/console/onboarding">
        <Sliders size={20} />
        <span>
          <b>{t("units.setup")}</b>
          {t("units.setupBody")}
        </span>
        <ChevronRight size={18} />
      </Link>
      {dialog}
      {deleting && (
        <DeleteUnit
          unit={deleting}
          onClose={() => setDeleting(null)}
          onDone={(message) => {
            setDeleting(null);
            onSaved(message);
          }}
        />
      )}
    </>
  );
}

/** Removing a unit cannot be undone (data/settings.delete_clinic), and the question says so. */
function DeleteUnit({ unit, onClose, onDone }: EditProps & { unit: Unit }) {
  const { t } = useTranslation("settings");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  async function remove() {
    setBusy(true);
    setFailure(null);
    try {
      await api(`/admin/clinics/${encodeURIComponent(unit.clinicId)}`, { method: "DELETE" });
      onDone(t("units.removed", { name: unit.name }));
    } catch (caught) {
      const holds = caught instanceof ApiError && (caught.detail as { rule?: string; holds?: string[] } | undefined);
      setFailure(
        holds && holds.rule === "UNIT_IN_USE"
          ? t("units.inUse", { what: (holds.holds ?? []).map((id) => t(`units.holds.${id}`)).join(", ") })
          : `${sentence(caught instanceof Error ? caught.message : t("notSaved"))} ${t("nothingChanged")}`,
      );
      setBusy(false);
    }
  }
  return (
    <Ask
      danger
      title={t("units.removeTitle", { name: unit.name })}
      lede={t("units.removeBody")}
      icon={Trash}
      busy={busy}
      failure={failure}
      keep={t("units.keep")}
      go={t("units.removeDo")}
      busyText={t("units.removing")}
      onGo={() => void remove()}
      onClose={onClose}
    >
      <Notice>{t("units.removeFirst")}</Notice>
    </Ask>
  );
}

function UnitDialog({ unit, onClose, onDone }: EditProps & { unit: Unit | null }) {
  const { t } = useTranslation("settings");
  const initial = nationalInput(unit?.phone ?? "", HOME_COUNTRY);
  const [name, setName] = useState(unit?.name ?? "");
  const [address, setAddress] = useState(unit?.address ?? "");
  const [phone, setPhone] = useState(initial.text);
  const [country, setCountry] = useState<CountryCode>(initial.country);
  const [description, setDescription] = useState(unit?.description ?? "");
  const [services, setServices] = useState<string[]>(unit?.services ?? []);
  const [adding, setAdding] = useState("");
  const [week, setWeek] = useState<Week>(() => weekFrom(unit?.openingHours, NEW_UNIT_HOURS));
  const [holidays, setHolidays] = useState(unit?.opensOnHolidays ?? false);
  const [building, setBuilding] = useState(unit?.location?.building ?? "");
  const [floor, setFloor] = useState(unit?.location?.floor ?? "");
  const [way, setWay] = useState(unit?.location?.directions ?? "");
  const [lat, setLat] = useState(String(unit?.location?.lat ?? ""));
  const [lng, setLng] = useState(String(unit?.location?.lng ?? ""));
  const [locating, setLocating] = useState(false);
  const fields = useTouched<"name" | "address" | "point">();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  function add() {
    const service = adding.trim();
    if (service && !services.includes(service) && services.length < MAX_SERVICES) setServices([...services, service]);
    setAdding("");
  }

  /** Standing at the unit's door, the administrator can take its position from the device. */
  function here() {
    if (!navigator.geolocation) {
      setFailure(t("unit.noPosition"));
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setLat(position.coords.latitude.toFixed(6));
        setLng(position.coords.longitude.toFixed(6));
        setLocating(false);
      },
      () => {
        setFailure(t("unit.positionFailed"));
        setLocating(false);
      },
      { enableHighAccuracy: true, timeout: 15000 },
    );
  }

  const placed = lat.trim() !== "" || lng.trim() !== "";
  const pointOk = !placed || (Number.isFinite(Number(lat)) && Number.isFinite(Number(lng)) && lat.trim() !== "" && lng.trim() !== "");
  // The server keeps an address once there is one; it can be changed, not emptied.
  const addressOk = Boolean(address.trim()) || !unit?.address;
  const location =
    building.trim() || floor.trim() || way.trim() || placed
      ? {
          ...(building.trim() ? { building: building.trim() } : {}),
          ...(floor.trim() ? { floor: floor.trim() } : {}),
          ...(way.trim() ? { directions: way.trim() } : {}),
          ...(placed ? { lat: Number(lat), lng: Number(lng) } : {}),
        }
      : null;

  async function submit() {
    setBusy(true);
    setFailure(null);
    const json = {
      name: name.trim(),
      ...(address.trim() ? { address: address.trim() } : {}),
      phone: phone.trim() ? normalisePhone(phone, country) : "",
      description: description.trim(),
      services,
      openingHours: daysOf(week),
      opensOnHolidays: holidays,
      location,
    };
    try {
      if (unit) await api(`/admin/clinics/${encodeURIComponent(unit.clinicId)}`, { method: "PATCH", json });
      else await api("/admin/clinics", { method: "POST", json });
      onDone(t(unit ? "unit.saved" : "unit.added", { name: json.name }));
    } catch (caught) {
      setFailure(`${sentence(caught instanceof Error ? caught.message : t("notSaved"))} ${t("nothingChanged")}`);
      setBusy(false);
    }
  }

  const text = (value: string, set: (value: string) => void) => ({
    value,
    placeholder: " ",
    onChange: (event: { target: { value: string } }) => set(event.target.value),
  });
  const wrongName = name.trim() ? null : t("unit.nameNeeded");
  const wrongAddress = addressOk ? null : t("unit.addressKept");
  const wrongPoint = pointOk ? null : t("unit.pointWrong");

  const about = (
    <>
      <Field
        label={t("unit.name")}
        maxLength={80}
        {...text(name, setName)}
        {...fields.leaving("name")}
        error={fields.said("name", wrongName)}
      />
      <Field
        label={t("unit.address")}
        maxLength={160}
        {...text(address, setAddress)}
        {...fields.leaving("address")}
        error={fields.said("address", wrongAddress)}
      />
      <div className="people-field">
        <PhoneField label={t("unit.phone")} value={phone} onChange={setPhone} country={country} onCountry={setCountry} />
      </div>
      <Area label={t("unit.description")} maxLength={300} value={description} onChange={(e) => setDescription(e.target.value)} />
    </>
  );
  const offers = (
    <>
      <div className="set-adding">
        <Field
          label={t("unit.service")}
          maxLength={60}
          {...text(adding, setAdding)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add();
            }
          }}
        />
        <RippleButton className="people-pill" onClick={add} disabled={!adding.trim()}>
          <Plus size={16} />
          {t("unit.addService")}
        </RippleButton>
      </div>
      {services.length > 0 ? (
        <span className="set-services">
          {services.map((service) => (
            <button
              key={service}
              type="button"
              aria-label={t("unit.removeService", { service })}
              onClick={() => setServices(services.filter((s) => s !== service))}
            >
              {service}
              <Close size={14} />
            </button>
          ))}
        </span>
      ) : (
        <p className="set-hint">{t("unit.noServices")}</p>
      )}
    </>
  );
  const open = (
    <>
      <OpeningHours week={week} onChange={setWeek} />
      <div className="set-offered">
        <span>
          <b>{t("unit.holidays")}</b>
          {t("unit.holidaysHint")}
        </span>
        <Switch label={t("unit.holidays")} checked={holidays} onChange={setHolidays} />
      </div>
    </>
  );
  const place = (
    <>
      <p className="set-hint">{t("unit.whereHint")}</p>
      <div className="people-pair">
        <Field label={t("unit.building")} maxLength={60} {...text(building, setBuilding)} />
        <Field label={t("unit.floor")} maxLength={30} {...text(floor, setFloor)} />
      </div>
      <Area
        label={t("unit.way")}
        maxLength={300}
        placeholder={t("unit.wayPlaceholder")}
        value={way}
        onChange={(e) => setWay(e.target.value)}
      />
      <div className="people-pair" {...fields.leaving("point")}>
        <Field label={t("unit.lat")} inputMode="decimal" {...text(lat, setLat)} />
        <Field label={t("unit.lng")} inputMode="decimal" {...text(lng, setLng)} error={fields.said("point", wrongPoint)} />
      </div>
      <RippleButton className="people-pill set-here" onClick={here} disabled={locating} aria-busy={locating || undefined}>
        {locating ? <LoadingIndicator size={18} label={t("unit.locating")} /> : <Pin size={16} />}
        {t(locating ? "unit.locating" : "unit.here")}
      </RippleButton>
    </>
  );

  return (
    <FormSheet
      title={unit?.name ?? t("unit.new")}
      lede={t(unit ? "unit.lede" : "unit.newLede")}
      icon={Building}
      fresh={!unit}
      fields={fields}
      busy={busy}
      failure={failure}
      save={t(unit ? "unit.save" : "units.add")}
      onSave={() => void submit()}
      onClose={onClose}
      parts={[
        { id: "about", label: t("unit.parts.about"), wrong: { name: wrongName, address: wrongAddress }, body: about },
        { id: "services", label: t("unit.parts.services"), body: offers },
        { id: "hours", label: t("unit.parts.hours"), body: open },
        { id: "place", label: t("unit.parts.place"), wrong: { point: wrongPoint }, body: place },
      ]}
    />
  );
}

/** A unit's week: a switch for each day, and its hours when it is open. */
function OpeningHours({ week, onChange }: { week: Week; onChange: (week: Week) => void }) {
  const { t, i18n } = useTranslation("settings");
  const names = t("weekdays", { returnObjects: true, lng: i18n.language }) as unknown as string[];
  return (
    <ol className="set-week">
      {names.map((name, day) => {
        const row = week[String(day)] as Week[string];
        const set = (patch: Partial<typeof row>) => onChange({ ...week, [String(day)]: { ...row, ...patch } });
        return (
          <li key={name}>
            <Switch label={t("unit.open", { day: name })} checked={row.on} onChange={(on) => set({ on })} />
            <b>{name}</b>
            {row.on ? (
              <span className="set-week-times">
                {(["start", "end"] as const).map((end) => (
                  <SelectMenu
                    key={end}
                    label={t(end === "start" ? "unit.opens" : "unit.closes", { day: name })}
                    value={row[end]}
                    options={timeOptions(row[end])}
                    width={140}
                    onChange={(time) => set({ [end]: time })}
                  />
                ))}
              </span>
            ) : (
              <span className="set-week-off">{t("unit.closed")}</span>
            )}
          </li>
        );
      })}
    </ol>
  );
}

/* --------------------------------------------------------- visit types */

export function TypesSection({ found, onSaved }: ListProps) {
  const { t } = useTranslation("settings");
  const { minutes, ahead, money } = useWords();
  const [editing, edit] = useEditing();
  const [line, setLine] = useState<Line | null>(null);
  const grid = found.tenant.gridUnitMinutes;
  const all = typesInOrder(found.appointmentTypes);
  const listed = line ? all.filter((type) => type.serviceLine === line) : all;
  const pages = usePages(listed, PAGE_ROWS, `types|${line}`);
  const chosen = all.find((type) => type.appointmentTypeId === editing);
  const where = (ids: string[] | null) =>
    !ids?.length
      ? t("types.everyUnit")
      : ids.length === 1
        ? (found.clinics.find((c) => c.clinicId === ids[0])?.name ?? t("types.units", { count: 1 }))
        : t("types.units", { count: ids.length });
  const dialog = (chosen || editing === "new") && (
    <TypeDialog
      key={editing}
      type={chosen ?? null}
      found={found}
      onClose={() => edit(null)}
      onDone={(message) => {
        edit(null);
        onSaved(message);
      }}
    />
  );
  if (!all.length)
    return (
      <>
        <EmptyState icon={Clock} title={t("types.none")} body={t("types.noneBody")}>
          <RippleButton className="account-change" onClick={() => edit("new")}>
            {t("types.addFirst")}
          </RippleButton>
        </EmptyState>
        {dialog}
      </>
    );
  return (
    <>
      <div className="set-top">
        <p>{t("types.lede")}</p>
        <AddButton onClick={() => edit("new")}>{t("types.add")}</AddButton>
      </div>
      <div className="desk-tabs set-scroll" role="group" aria-label={t("types.filter")}>
        {([null, ...LINES] as const).map((id) => (
          <RippleButton
            key={id ?? "all"}
            className={`desk-tab${line === id ? " desk-tab-on" : ""}`}
            aria-pressed={line === id}
            onClick={() => setLine(id)}
          >
            {id ? t(`line.${id}`) : t("types.all")}
            <span className="desk-count">{id ? all.filter((type) => type.serviceLine === id).length : all.length}</span>
          </RippleButton>
        ))}
      </div>
      {!listed.length && line && (
        <EmptyState icon={Clock} title={t("types.noneOf", { line: t(`line.${line}`) })} body={t("types.noneOfBody")}>
          <button type="button" className="account-change" onClick={() => setLine(null)}>
            {t("types.showAll")}
          </button>
        </EmptyState>
      )}
      <ul className="set-cards" aria-label={t("sections.types")}>
        {pages.shown.map((type) => {
          const band = found.feeBands.find((b) => b.feeBandId === type.feeBandId);
          const off = type.active === false;
          return (
            <li key={type.appointmentTypeId} className={`set-card${off ? " set-card-off" : ""}`}>
              <RippleButton
                className="set-card-open set-card-plain"
                aria-label={t("change", { name: type.name })}
                onClick={() => edit(type.appointmentTypeId)}
              >
                <span className="set-card-name">
                  <b>{type.name}</b>
                  <span>{t(`bookedBy.${type.bookableBy}`)}</span>
                </span>
                <strong className="set-amount">{band ? money(band.baseAmountMinor, found.regionPack.currency) : t("types.noFee")}</strong>
                <span className="set-card-facts">
                  <span className="set-tag">{t(off ? "types.retired" : `line.${type.serviceLine}`)}</span>
                  <span>
                    {type.durationUnits
                      ? type.bufferUnits
                        ? t("types.length", { length: minutes(type.durationUnits * grid), turnaround: minutes(type.bufferUnits * grid) })
                        : minutes(type.durationUnits * grid)
                      : t("types.queued")}
                  </span>
                  <span>{where(type.clinicIds)}</span>
                  <span>
                    {type.cancellationWindowMinutes
                      ? t("types.cancel", { span: ahead(type.cancellationWindowMinutes) })
                      : t("types.cancelAnytime")}
                  </span>
                </span>
              </RippleButton>
            </li>
          );
        })}
      </ul>
      <Pages pages={pages} />
      {dialog}
    </>
  );
}

function TypeDialog({ type, found, onClose, onDone }: EditProps & { type: VisitType | null; found: Overview }) {
  const { t } = useTranslation("settings");
  const { minutes, ahead, money } = useWords();
  const grid = found.tenant.gridUnitMinutes;
  const [name, setName] = useState(type?.name ?? "");
  const [line, setLine] = useState<Line>(type?.serviceLine ?? "SPECIALIST");
  const [duration, setDuration] = useState(type?.durationUnits ?? NEW_TYPE.durationUnits);
  const [buffer, setBuffer] = useState<number>(type?.bufferUnits ?? NEW_TYPE.bufferUnits);
  const [bookable, setBookable] = useState<VisitType["bookableBy"]>(type?.bookableBy ?? "BOTH");
  const [band, setBand] = useState(type?.feeBandId ?? found.feeBands[0]?.feeBandId ?? "");
  const [units, setUnits] = useState<string[]>(type?.clinicIds ?? []);
  const [notice, setNotice] = useState<number>(type?.minNoticeMinutes ?? NEW_TYPE.minNoticeMinutes);
  const [advance, setAdvance] = useState<number>(type?.maxAdvanceDays ?? NEW_TYPE.maxAdvanceDays);
  const [cancelWindow, setCancelWindow] = useState<number>(type?.cancellationWindowMinutes ?? NEW_TYPE.cancellationWindowMinutes);
  const [active, setActive] = useState(type?.active !== false);
  const [intakeForm, setIntakeForm] = useState(type?.intakeFormId ?? "");
  const fields = useTouched<"name" | "fee">();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const procedure = line === "PROCEDURE";
  const general = line === "GENERAL";

  async function submit() {
    setBusy(true);
    setFailure(null);
    const json = {
      name: name.trim(),
      ...(type ? {} : { serviceLine: line }),
      durationUnits: general ? null : duration,
      bufferUnits: general ? 0 : buffer,
      bookableBy: procedure ? "STAFF" : bookable,
      feeBandId: band,
      clinicIds: units.length ? units : null,
      minNoticeMinutes: notice,
      maxAdvanceDays: advance,
      cancellationWindowMinutes: cancelWindow,
      active,
      intakeFormId: general ? null : intakeForm || null,
    };
    try {
      if (type) await api(`/admin/appointment-types/${encodeURIComponent(type.appointmentTypeId)}`, { method: "PATCH", json });
      else await api("/admin/appointment-types", { method: "POST", json });
      onDone(t(type ? "type.saved" : "type.added", { name: json.name }));
    } catch (caught) {
      setFailure(`${sentence(caught instanceof Error ? caught.message : t("notSaved"))} ${t("nothingChanged")}`);
      setBusy(false);
    }
  }

  const wrongName = name.trim() ? null : t("type.nameNeeded");
  const wrongFee = band ? null : t("type.noBands");

  const what = (
    <>
      <Field
        label={t("type.name")}
        placeholder=" "
        value={name}
        maxLength={80}
        onChange={(e) => setName(e.target.value)}
        {...fields.leaving("name")}
        error={fields.said("name", wrongName)}
      />
      <div className="set-kind">
        <h3>{t("type.line")}</h3>
        {type ? (
          // Fixed once the type exists: its visits were booked on that line.
          <p className="set-fixed">
            <span className="set-tag">{t(`line.${type.serviceLine}`)}</span>
            <span className="set-hint">{t("type.lineFixed")}</span>
          </p>
        ) : (
          <Segments label={t("type.line")} value={line} options={LINES.map((id) => ({ id, label: t(`line.${id}`) }))} onChange={setLine} />
        )}
        <p className="set-hint">{t(`type.about.${line}`)}</p>
      </div>
      {!general && (
        <div className="people-pair">
          <Pick
            label={t("type.length")}
            value={String(duration)}
            options={choices(CHOICES.lengthSteps, (n) => minutes(n * grid))}
            onChange={(v) => setDuration(Number(v))}
          />
          <Pick
            label={t("type.turnaround")}
            value={String(buffer)}
            options={choices(CHOICES.turnaroundSteps, (n) => (n ? minutes(n * grid) : t("type.nothing")))}
            onChange={(v) => setBuffer(Number(v))}
          />
        </div>
      )}
      <Pick
        label={t("type.fee")}
        value={band}
        options={found.feeBands.map((b) => ({
          id: b.feeBandId,
          label: b.practice,
          hint: money(b.baseAmountMinor, found.regionPack.currency),
        }))}
        onChange={setBand}
      />
      {wrongFee && <Notice>{wrongFee}</Notice>}
    </>
  );
  const booking = (
    <>
      {!procedure && (
        <div className="set-kind">
          <h3>{t("type.bookedBy")}</h3>
          <Segments
            label={t("type.bookedBy")}
            value={bookable}
            options={(["BOTH", "STAFF", "PATIENT"] as const).map((id) => ({ id, label: t(`bookedBy.${id}`) }))}
            onChange={setBookable}
          />
        </div>
      )}
      {!general && (
        <div className="people-pair">
          <Pick
            label={t("type.notice")}
            value={String(notice)}
            options={choices(CHOICES.noticeMinutes, (n) => (n ? t("type.noticeAhead", { span: ahead(n) }) : t("type.nothing")))}
            onChange={(v) => setNotice(Number(v))}
          />
          <Pick
            label={t("type.advance")}
            value={String(advance)}
            options={choices(CHOICES.advanceDays, (n) => t("type.advanceDays", { count: n }))}
            onChange={(v) => setAdvance(Number(v))}
          />
        </div>
      )}
      <Pick
        label={t("type.cancel")}
        value={String(cancelWindow)}
        options={choices(CHOICES.cancelMinutes, (n) => (n ? t("type.upTo", { span: ahead(n) }) : t("type.anyTime")))}
        onChange={(v) => setCancelWindow(Number(v))}
      />
      {!general && (
        <Pick
          label={t("type.questions")}
          value={intakeForm}
          options={[
            { id: "", label: t("type.noQuestions") },
            ...(found.intakeForms ?? []).map((f) => ({
              id: f.intakeFormId,
              label: f.name,
              hint: t("forms.questions", { count: f.fields.length }),
            })),
          ]}
          onChange={setIntakeForm}
        />
      )}
    </>
  );
  const where = (
    <>
      <p className="set-hint">{t("type.whereHint")}</p>
      <div className="set-units">
        {found.clinics.map((c) => (
          <Checkbox
            key={c.clinicId}
            checked={units.includes(c.clinicId)}
            onChange={(on) => setUnits(on ? [...units, c.clinicId] : units.filter((u) => u !== c.clinicId))}
          >
            {c.name}
          </Checkbox>
        ))}
      </div>
      {type && (
        <div className="set-offered">
          <span>
            <b>{t("type.offered")}</b>
            {t("type.offeredHint")}
          </span>
          <Switch label={t("type.offered")} checked={active} onChange={setActive} />
        </div>
      )}
    </>
  );

  return (
    <FormSheet
      title={type?.name ?? t("type.new")}
      lede={t(type ? "type.lede" : "type.newLede")}
      icon={Clock}
      fresh={!type}
      fields={fields}
      busy={busy}
      failure={failure}
      save={t(type ? "type.save" : "types.add")}
      onSave={() => void submit()}
      onClose={onClose}
      parts={[
        { id: "what", label: t("type.parts.what"), wrong: { name: wrongName, fee: wrongFee }, body: what },
        { id: "booking", label: t("type.parts.booking"), body: booking },
        { id: "where", label: t("type.where"), body: where },
      ]}
    />
  );
}

/* ---------------------------------------------------------------- fees */

export function FeesSection({ found, onSaved }: ListProps) {
  const { t } = useTranslation("settings");
  const { money, date } = useWords();
  const [editing, edit] = useEditing();
  const chosen = found.feeBands.find((b) => b.feeBandId === editing);
  const uses = (id: string) => found.appointmentTypes.filter((type) => type.feeBandId === id && type.active !== false).length;
  if (!found.feeBands.length) return <EmptyState icon={Star} title={t("fees.none")} body={t("fees.noneBody")} />;
  return (
    <>
      <p className="set-note">
        <Shield size={20} />
        <span>{t("fees.note")}</span>
      </p>
      <ul className="set-cards" aria-label={t("sections.fees")}>
        {found.feeBands.map((b) => (
          <li key={b.feeBandId} className="set-card">
            <RippleButton
              className="set-card-open set-card-plain"
              aria-label={t("change", { name: b.practice })}
              onClick={() => edit(b.feeBandId)}
            >
              <span className="set-card-name">
                <b>{b.practice}</b>
                <span>{t("fees.uses", { count: uses(b.feeBandId) })}</span>
              </span>
              <Pencil size={18} className="set-card-pen" />
              <strong className="set-amount set-amount-big">{money(b.baseAmountMinor, found.regionPack.currency)}</strong>
              <span className="set-card-facts">
                <span>{t("fees.since", { date: date(b.effectiveFrom) })}</span>
                <span>{b.scheduleReference || t("fees.noReference")}</span>
              </span>
            </RippleButton>
          </li>
        ))}
      </ul>
      {chosen && (
        <BandDialog
          key={chosen.feeBandId}
          band={chosen}
          currency={found.regionPack.currency}
          onClose={() => edit(null)}
          onDone={(message) => {
            edit(null);
            onSaved(message);
          }}
        />
      )}
    </>
  );
}

function BandDialog({ band, currency, onClose, onDone }: EditProps & { band: FeeBand; currency: string }) {
  const { t } = useTranslation("settings");
  const words = useWords();
  const money = (amount: number) => words.money(amount, currency);
  const [amount, setAmount] = useState(String(band.baseAmountMinor));
  const [reference, setReference] = useState(band.scheduleReference ?? "");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const fields = useTouched<"amount">();
  const value = feeTyped(amount);
  const surprise = value === null ? null : feeSurprise(value, band.baseAmountMinor);

  async function submit() {
    if (value === null) return;
    setBusy(true);
    setFailure(null);
    try {
      await api(`/admin/fee-bands/${encodeURIComponent(band.feeBandId)}`, {
        method: "PUT",
        json: { practice: band.practice, baseAmountMinor: value, scheduleReference: reference.trim() },
      });
      onDone(t("fee.saved", { name: band.practice, amount: money(value) }));
    } catch (caught) {
      setFailure(`${sentence(caught instanceof Error ? caught.message : t("notSaved"))} ${t("nothingChanged")}`);
      setBusy(false);
    }
  }

  const wrongAmount = value === null ? t("fee.wrong", { most: money(MAX_FEE) }) : null;
  return (
    <FormSheet
      title={band.practice}
      lede={t("fee.lede", { amount: money(band.baseAmountMinor) })}
      icon={Star}
      fields={fields}
      busy={busy}
      failure={failure}
      save={t("fee.save")}
      unchanged={value === band.baseAmountMinor}
      onSave={() => void submit()}
      onClose={onClose}
      parts={[
        {
          id: "fee",
          label: band.practice,
          wrong: { amount: wrongAmount },
          body: (
            <>
              <Field
                label={t("fee.amount", { currency })}
                inputMode="numeric"
                placeholder=" "
                value={amount}
                hint={value === null ? undefined : money(value)}
                error={fields.said("amount", wrongAmount)}
                {...fields.leaving("amount")}
                onChange={(e) => setAmount(e.target.value)}
              />
              {surprise && <Notice>{t(`fee.${surprise}`, { name: band.practice, amount: money(band.baseAmountMinor) })}</Notice>}
              <Field
                label={t("fee.reference")}
                placeholder=" "
                hint={t("fee.referenceHint")}
                value={reference}
                maxLength={160}
                onChange={(e) => setReference(e.target.value)}
              />
            </>
          ),
        },
      ]}
    />
  );
}
