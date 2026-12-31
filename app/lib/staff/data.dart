import 'dart:async';

import 'package:flutter/widgets.dart';

import '../l10n/words.dart';
import '../api/api.dart';
import '../patient/data.dart';
import 'density_rules.dart';

/// What the staff screens read, as web/src/staff/data.tsx: the directory,
/// units and appointment types once for the console; a day or a week by the
/// screen that shows it. Who sees what is the API's decision (FR-STF-01).
class StaffDirectory {
  StaffDirectory({required this.clinicians, required this.clinics, required this.types, this.reminderLeadHours = 24});
  final List<Clinician> clinicians;
  final List<Clinic> clinics;
  final List<AppointmentType> types;

  /// How long before a visit its reminder goes: the hospital's own setting (FR-REM-01).
  final int reminderLeadHours;

  Clinician? clinician(String? id) => clinicians.where((c) => c.id == id).firstOrNull;
  Clinic? clinic(String? id) => clinics.where((c) => c.id == id).firstOrNull;
  AppointmentType? type(String? id) => types.where((t) => t.id == id).firstOrNull;
}

class StaffStore extends ChangeNotifier {
  StaffStore(this.api, this.me);
  final Api api;
  final Me me;
  StaffDirectory? directory;
  String? failure;

  /// Bumped whenever a visit changes, so a list on screen loads again.
  int revision = 0;
  void changed() {
    revision++;
    notifyListeners();
  }

  Future<void> load() async {
    try {
      final r = await Future.wait([
        all(api, '/clinicians', 'clinicians'),
        all(api, '/clinics', 'clinics'),
        all(api, '/appointment-types', 'appointmentTypes'),
        api.get('/appointment-types').then((r) => [r]),
      ]);
      directory = StaffDirectory(
        clinicians: r[0].map(Clinician.new).toList(),
        clinics: r[1].map(Clinic.new).toList(),
        types: r[2].map(AppointmentType.new).toList(),
        reminderLeadHours: r[3].first['reminderLeadHours'] as int? ?? 24,
      );
      failure = null;
    } on ApiError catch (e) {
      failure = e.message;
    }
    notifyListeners();
  }

  StaffRole get role => roleOf(me);
  bool get ownCalendar => role == StaffRole.clinician;

  /// The unit the console works in: the staff member's own.
  String? get clinicId => me.clinicId ?? directory?.clinics.firstOrNull?.id;

  /// Whether the unit runs the outpatient queue (FR-BKG-13). An administrator
  /// is in no unit, so runs none.
  bool get runsQueue =>
      role != StaffRole.admin &&
      (directory?.types.any((t) => t.serviceLine == 'GENERAL' && t.offeredAt(me.clinicId)) ?? false);

  /// The queue is a general practitioner's day, so it comes first for them.
  bool get queueFirst => runsQueue && ownCalendar;

  /// Whether the unit has visits booked with a doctor, and not the queue alone.
  bool get booksDoctors => directory?.types.any((t) => withDoctor(t, me.clinicId)) ?? false;

  /// Whether the person books visits at all. An administrator books none
  /// (spec/roles.py), and a clinician books only with themselves: one whose
  /// unit offers nothing but the queue has nothing to book.
  bool get books => switch (role) {
    StaffRole.admin => false,
    StaffRole.clinician => booksDoctors,
    _ => true,
  };

  /// Whether the person records who came: everyone in a unit, and no administrator.
  bool get records => role != StaffRole.admin;

  /// The clinicians the person deals with: their unit's, or all of them.
  List<Clinician> get clinicians => [
    for (final c in directory?.clinicians ?? const <Clinician>[])
      if (me.clinicId == null || c.clinicId == me.clinicId) c,
  ];

  /// The visits of one day, or of several, that this person may see (FR-STF-01).
  Future<Schedule> schedule(String from, {String? to}) {
    final span = to == null || to == from ? 'date=$from' : 'from=$from&to=$to';
    return _page(
      ownCalendar
          ? '/clinicians/${me.staffId}/calendar?from=$from&to=${to ?? from}'
          : '/clinics/${Uri.encodeComponent(clinicId ?? '')}/day?$span',
    );
  }

  /// How many visits each day has, for the month and the year: counts, and
  /// nobody named. A clinician reads their own whoever is asked for.
  Future<List<DayCount>> days(String from, String to, {String? clinician}) async {
    final who = ownCalendar ? me.staffId : clinician;
    final of = who == null
        ? 'clinics/${Uri.encodeComponent(clinicId ?? '')}'
        : 'clinicians/${Uri.encodeComponent(who)}';
    final found = await api.get('/$of/days?from=$from&to=$to');
    return [for (final day in found['days'] as List? ?? const []) DayCount.of(day as Map<String, dynamic>)];
  }

  Future<Schedule> _page(String url) async {
    final appointments = <Appointment>[];
    final patients = <String, PatientName>{};
    String? cursor;
    for (var page = 0; page < 50; page++) {
      final join = url.contains('?') ? '&' : '?';
      final found = await api.get(cursor == null ? url : '$url${join}cursor=${Uri.encodeQueryComponent(cursor)}');
      appointments.addAll(
        (found['appointments'] as List? ?? const []).cast<Map<String, dynamic>>().map(Appointment.new),
      );
      (found['patients'] as Map? ?? const {}).forEach(
        (k, v) => patients['$k'] = PatientName((v as Map)['givenName'] as String?, v['familyName'] as String?),
      );
      cursor = found['nextCursor'] as String?;
      if (cursor == null) break;
    }
    return Schedule(appointments, patients);
  }
}

class PatientName {
  const PatientName(this.given, this.family);
  final String? given;
  final String? family;
  String get full => [given, family].whereType<String>().where((s) => s.isNotEmpty).join(' ');
  String get initials => [given, family].whereType<String>().where((s) => s.isNotEmpty).map((s) => s[0]).join();
}

class Schedule {
  const Schedule(this.appointments, this.patients);
  final List<Appointment> appointments;
  final Map<String, PatientName> patients;
  String nameOf(Appointment a) {
    final n = patients[a.patientId]?.full ?? '';
    return n.isEmpty ? tr('Patient') : n;
  }
}

enum StaffRole { receptionist, clinician, manager, admin }

/// The widest view an account's roles give (web: roleOf).
StaffRole roleOf(Me me) {
  if (me.roles.contains('TENANT_ADMIN')) return StaffRole.admin;
  if (me.roles.contains('CLINIC_MANAGER')) return StaffRole.manager;
  if (me.roles.contains('RECEPTIONIST')) return StaffRole.receptionist;
  if (me.roles.contains('CLINICIAN')) return StaffRole.clinician;
  return StaffRole.receptionist;
}

Map<StaffRole, String> get roleLabel => {
  StaffRole.receptionist: tr('Receptionist'),
  StaffRole.clinician: tr('Clinician'),
  StaffRole.manager: tr('Unit manager'),
  StaffRole.admin: tr('Administrator'),
};

/// A visit the staff book with one doctor, at a time; the rest is the queue's or the patient's.
bool withDoctor(AppointmentType t, String? unit) =>
    t.serviceLine != 'GENERAL' && t.durationUnits != null && t.bookableBy != 'PATIENT' && t.offeredAt(unit);

const cancelledStates = ['PATIENT_CANCELLED', 'CLINIC_CANCELLED', 'DECLINED'];
const scheduledStates = ['BOOKED', 'CONFIRMED', 'RESCHEDULED', 'DISRUPTED'];

enum StaffTone { booked, confirmed, awaiting, cancelled, neutral }

/// How the console words a state (web: labels.ts).
(String, StaffTone) staffState(String state) => switch (state) {
  'REQUESTED' => (tr('Closed'), StaffTone.neutral),
  'DECLINED' => (tr('Declined'), StaffTone.cancelled),
  'BOOKED' => (tr('Confirmed'), StaffTone.booked),
  'CONFIRMED' => (tr('Patient confirmed'), StaffTone.booked),
  'RESCHEDULED' => (tr('Rescheduled'), StaffTone.booked),
  'DISRUPTED' => (tr('New time needed'), StaffTone.awaiting),
  'ARRIVED' => (tr('Arrived'), StaffTone.confirmed),
  'IN_CONSULTATION' => (tr('In consultation'), StaffTone.confirmed),
  'COMPLETED' || 'AWAITING_FEEDBACK' => (tr('Attended'), StaffTone.neutral),
  'CLINIC_CANCELLED' => (tr('Cancelled by the hospital'), StaffTone.cancelled),
  'PATIENT_CANCELLED' => (tr('Cancelled by patient'), StaffTone.cancelled),
  'NO_SHOW' => (tr('No-show'), StaffTone.awaiting),
  _ => (state, StaffTone.neutral),
};

Map<String, String> get bookedBy => {
  'PATIENT': tr('Booked by the patient'),
  'RECEPTIONIST': tr('Booked by a receptionist'),
  'CLINICIAN': tr('Booked by a clinician'),
  'CLINIC_MANAGER': tr('Booked by the unit manager'),
};

/// Still holding its time 30 minutes after its end: was the patient there?
bool noShowDue(Appointment a, [DateTime? now]) =>
    scheduledStates.contains(a.state) && !(now ?? DateTime.now()).isBefore(a.endAt.add(const Duration(minutes: 30)));

/// The four figures above the day.
({int booked, int ahead, int cancelled, int reminders}) tally(List<Appointment> list, [DateTime? now]) {
  final at = now ?? DateTime.now();
  final live = list.where((a) => !cancelledStates.contains(a.state)).toList();
  final active = list.where((a) => activeStates.contains(a.state));
  return (
    booked: live.length,
    ahead: active.where((a) => a.startAt.isAfter(at)).length,
    cancelled: list.length - live.length,
    reminders: active.where((a) => reminderAt(a)?.isAfter(at) ?? false).length,
  );
}

/// Monday of a clinic date's week.
String mondayOf(String date) {
  final d = DateTime.parse(date);
  return ClinicClock.shiftDate(date, -(d.weekday - 1));
}

/// How often the console reads what is on screen again: more than one person records on it.
const refreshEvery = Duration(seconds: 60);

/// Something on screen that others change too: read now, every minute while
/// the app is in front, and when it comes back. A reading that fails leaves
/// what was there, so the work goes on; [failure] is said only with nothing to show.
class LiveRead<T> extends ChangeNotifier {
  LiveRead(this.api, this._read, {this.every = refreshEvery}) {
    _seen = AppLifecycleListener(onResume: _start, onHide: () => _timer?.cancel());
    _start();
  }
  final Api api;
  final Future<T> Function() _read;
  final Duration every;
  late final AppLifecycleListener _seen;
  Timer? _timer;
  bool _gone = false;

  /// The reading asked for last: an answer to an earlier one is dropped.
  int _asked = 0;

  T? value;
  String? failure;
  bool get loading => value == null && failure == null;

  void _start() {
    _timer?.cancel();
    unawaited(read());
    _timer = Timer.periodic(every, (_) => unawaited(read()));
  }

  /// From nothing: another day, or another try.
  void again() {
    value = null;
    failure = null;
    notifyListeners();
    _start();
  }

  Future<void> read() async {
    final mine = ++_asked;
    try {
      final found = await _read();
      if (_gone || mine != _asked) return;
      value = found;
      failure = null;
    } on ApiError catch (e) {
      if (_gone || mine != _asked) return;
      failure = e.message;
    }
    notifyListeners();
  }

  @override
  void dispose() {
    _gone = true;
    _timer?.cancel();
    _seen.dispose();
    super.dispose();
  }
}
