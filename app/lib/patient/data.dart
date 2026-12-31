import 'dart:async';

import 'package:flutter/foundation.dart';

import '../l10n/words.dart';
import '../api/api.dart';

/// What the patient screens read, loaded once and joined, as
/// web/src/patient/data.tsx does: the visits with the directory, the units and
/// the appointment types, so every screen shows names rather than ids.
class Appointment {
  Appointment(this.raw);
  final Map<String, dynamic> raw;
  String get id => raw['appointmentId'] as String;
  String get reference => raw['reference'] as String? ?? '';
  String get clinicId => raw['clinicId'] as String? ?? '';
  String get typeId => raw['appointmentTypeId'] as String? ?? '';
  String? get clinicianId => raw['clinicianProfileId'] as String?;
  DateTime get startAt => DateTime.parse(raw['startAt'] as String);
  DateTime get endAt => DateTime.parse(raw['endAt'] as String);
  DateTime get createdAt => DateTime.tryParse(raw['createdAt'] as String? ?? '') ?? startAt;
  String get state => raw['state'] as String? ?? '';
  String? get sessionId => raw['sessionId'] as String?;

  /// How long ahead it may be cancelled for a full refund, as it stood when booked (ADR 0034).
  int? get cancellationWindowMinutes => raw['cancellationWindowMinutes'] as int?;
  int? get position => raw['position'] as int?;
  String? get patientId => raw['patientProfileId'] as String?;
  String? get channel => raw['channel'] as String?;
  String? get bookedByRole => raw['bookedByRole'] as String?;
  int get version => raw['version'] as int? ?? 1;

  /// A queue ticket's arrival window (FR-BKG-11).
  DateTime? get arrivalWindowStart => DateTime.tryParse(raw['arrivalWindowStart'] as String? ?? '');
  DateTime? get arrivalWindowEnd => DateTime.tryParse(raw['arrivalWindowEnd'] as String? ?? '');

  /// Only on an old procedure request (ADR 0026): what was asked, and why it was declined.
  String? get requestNote => raw['requestNote'] as String?;
  String? get declineReason => raw['declineReason'] as String?;
}

class Clinician {
  Clinician(this.raw);
  final Map<String, dynamic> raw;
  String get id => raw['clinicianProfileId'] as String;
  String? get clinicId => raw['clinicId'] as String?;
  String? get givenName => raw['givenName'] as String?;
  String? get familyName => raw['familyName'] as String?;
  String? get specialty => raw['specialty'] as String?;
  String get seniority => raw['seniorityBand'] as String? ?? 'ESTABLISHED';
  int? get registrationYear => raw['registrationYear'] as int?;
  List<String> get qualifications => (raw['qualifications'] as List? ?? const []).cast<String>();
  List<String> get languages => (raw['languages'] as List? ?? const []).cast<String>();
  String get name => 'Dr ${[givenName, familyName].whereType<String>().join(' ')}';

  /// Years on the Order's roll, as the directory frame shows it: "10y+".
  String? get experience {
    final year = registrationYear;
    if (year == null) return null;
    final years = DateTime.now().year - year;
    if (years < 1) return tr('New');
    final fives = (years ~/ 5) * 5;
    return '${fives == 0 ? years : fives}y+';
  }
}

/// "Dr Esther Mbarga", or "Your clinician" when there is none yet.
String clinicianName(Clinician? c) => c?.name ?? tr('Your clinician');

/// A language code, as a person reads it.
String languageName(String code) => {'en': 'English', 'fr': tr('French')}[code] ?? code.toUpperCase();

class Clinic {
  Clinic(this.raw);
  final Map<String, dynamic> raw;
  String get id => raw['clinicId'] as String;
  String get name => raw['name'] as String? ?? '';
  String? get address => raw['address'] as String?;

  /// Null when the unit has none, which is kept as nothing written.
  String? get phone => switch (raw['phone']) {
    final String number when number.trim().isNotEmpty => number,
    _ => null,
  };
  String? get description => raw['description'] as String?;
  List<String> get services => (raw['services'] as List? ?? const []).cast<String>();
  Map<String, dynamic>? get openingHours => raw['openingHours'] as Map<String, dynamic>?;

  /// The unit's hours on the weekday of an instant, in its own time, or null when closed.
  ({String start, String end})? hoursOn([DateTime? instant]) {
    final day = ClinicClock.local(instant ?? DateTime.now()).weekday - 1;
    final span = openingHours?['$day'] as Map?;
    return span == null ? null : (start: span['start'] as String, end: span['end'] as String);
  }

  /// Where the unit is inside its hospital (2026-09-28): building, floor,
  /// walking directions, and the entrance as decimal degrees in text.
  Map<String, dynamic>? get location => raw['location'] as Map<String, dynamic>?;
  String? get building => location?['building'] as String?;
  String? get floor => location?['floor'] as String?;
  String? get walkingDirections => location?['directions'] as String?;
  String get whereInside => [building, floor].whereType<String>().where((s) => s.isNotEmpty).join(' · ');

  /// The entrance on the map, when the hospital has placed it.
  ({double lat, double lng})? get entrance {
    final lat = double.tryParse('${location?['lat'] ?? ''}');
    final lng = double.tryParse('${location?['lng'] ?? ''}');
    return lat == null || lng == null ? null : (lat: lat, lng: lng);
  }

  /// Directions to the hospital itself, by its street address: maps apps
  /// know the hospital, not its units.
  Uri get directions =>
      Uri.parse('https://www.google.com/maps/search/?api=1&query=${Uri.encodeQueryComponent(address ?? '')}');
}

class AppointmentType {
  AppointmentType(this.raw);
  final Map<String, dynamic> raw;
  String get id => raw['appointmentTypeId'] as String;
  String? get code => raw['code'] as String?;
  String get name => raw['name'] as String? ?? '';
  String get serviceLine => raw['serviceLine'] as String? ?? '';
  int? get durationUnits => raw['durationUnits'] as int?;
  int get bufferUnits => raw['bufferUnits'] as int? ?? 0;
  String get bookableBy => raw['bookableBy'] as String? ?? 'BOTH';
  int? get minNoticeMinutes => raw['minNoticeMinutes'] as int?;
  int? get maxAdvanceDays => raw['maxAdvanceDays'] as int?;
  int? get cancellationWindowMinutes => raw['cancellationWindowMinutes'] as int?;
  String? get feeBandId => raw['feeBandId'] as String?;

  /// "5,000 XAF", or null where the hospital has set no fee for it.
  String? get fee {
    final amount = (raw['feeAmountMinor'] as num?)?.toInt();
    if (amount == null) return null;
    final grouped = '$amount'.replaceAllMapped(RegExp(r'(\d)(?=(\d{3})+$)'), (m) => '${m[1]},');
    return '$grouped ${raw['feeCurrency'] ?? 'XAF'}';
  }

  List<String> get clinicIds => (raw['clinicIds'] as List? ?? const []).cast<String>();

  /// The questions this type asks before the visit (care context), if any.
  Map<String, dynamic>? get intakeForm => raw['intakeForm'] as Map<String, dynamic>?;

  /// Whether it can be booked at a unit (atria.core.settings.offered_at).
  bool offeredAt(String? clinicId) => clinicIds.isEmpty || (clinicId != null && clinicIds.contains(clinicId));
}

/// The specialist types a patient books at a unit, the first visit first.
List<AppointmentType> specialistTypes(List<AppointmentType> types, String? clinicId) {
  final found = types
      .where((t) => t.serviceLine == 'SPECIALIST' && t.durationUnits != null && t.offeredAt(clinicId))
      .toList();
  found.sort((a, b) => (b.code == 'SPEC_FIRST' ? 1 : 0) - (a.code == 'SPEC_FIRST' ? 1 : 0));
  return found;
}

class PatientData {
  PatientData({
    required this.appointments,
    required this.clinicians,
    required this.clinics,
    required this.types,
    this.gridUnitMinutes = 10,
    this.reminderLeadHours = 24,
  }) : bookable = clinicians.where((c) => specialistTypes(types, c.clinicId).isNotEmpty).toList();

  /// The tenant's booking grid; a type's length is its units times this.
  final int gridUnitMinutes;

  /// How long before a visit its text reminder goes out.
  final int reminderLeadHours;

  final List<Appointment> appointments;
  final List<Clinician> clinicians;

  /// Those a patient books by appointment; the outpatient doctors see the queue.
  final List<Clinician> bookable;
  final List<Clinic> clinics;
  final List<AppointmentType> types;

  PatientData withAppointments(List<Appointment> appointments) => PatientData(
    appointments: appointments,
    clinicians: clinicians,
    clinics: clinics,
    types: types,
    gridUnitMinutes: gridUnitMinutes,
    reminderLeadHours: reminderLeadHours,
  );

  Clinician? clinicianOf(Appointment a) => clinicians.where((c) => c.id == a.clinicianId).firstOrNull;
  Clinic? clinicOf(Appointment a) => clinics.where((c) => c.id == a.clinicId).firstOrNull;
  AppointmentType? typeOf(Appointment a) => types.where((t) => t.id == a.typeId).firstOrNull;
}

/// Every page of a list, joined, as the web's apiAll does.
Future<List<Map<String, dynamic>>> all(Api api, String path, String key) async {
  final items = <Map<String, dynamic>>[];
  String? cursor;
  for (var page = 0; page < 200; page++) {
    final join = path.contains('?') ? '&' : '?';
    final found = await api.get(cursor == null ? path : '$path${join}cursor=${Uri.encodeQueryComponent(cursor)}');
    items.addAll((found[key] as List? ?? const []).cast<Map<String, dynamic>>());
    cursor = found['nextCursor'] as String?;
    if (cursor == null) break;
  }
  return items;
}

sealed class DataState {
  const DataState();
}

class DataLoading extends DataState {
  const DataLoading();
}

class DataReady extends DataState {
  const DataReady(this.data);
  final PatientData data;
}

class DataFailed extends DataState {
  const DataFailed(this.message);
  final String message;
}

class PatientStore extends ChangeNotifier {
  PatientStore(this.api);
  final Api api;
  DataState state = const DataLoading();
  int _turn = 0;

  /// The pages are about somebody else now: nothing of the last one stays.
  void startOver() {
    _turn++;
    state = const DataLoading();
    notifyListeners();
    unawaited(reload());
  }

  /// A visit just made or changed, shown at once: the page after a booking
  /// does not wait on every list being read again.
  void put(Appointment visit) {
    if (state case DataReady(:final data)) {
      state = DataReady(data.withAppointments([...data.appointments.where((a) => a.id != visit.id), visit]));
      notifyListeners();
    }
  }

  /// Reads everything again. [quiet], what is on screen stays through a failure.
  Future<void> reload({bool quiet = false}) async {
    final turn = _turn;
    try {
      final results = await Future.wait([
        all(api, '/patients/me/appointments?when=all', 'appointments'),
        all(api, '/clinicians', 'clinicians'),
        all(api, '/clinics', 'clinics'),
        all(api, '/appointment-types', 'appointmentTypes'),
        api.get('/appointment-types').then((r) => [r]),
      ]);
      if (turn != _turn) return;
      state = DataReady(
        PatientData(
          appointments: results[0].map(Appointment.new).toList(),
          clinicians: results[1].map(Clinician.new).toList(),
          clinics: results[2].map(Clinic.new).toList(),
          types: results[3].map(AppointmentType.new).toList(),
          gridUnitMinutes: results[4].first['gridUnitMinutes'] as int? ?? 10,
          reminderLeadHours: results[4].first['reminderLeadHours'] as int? ?? 24,
        ),
      );
    } on ApiError catch (e) {
      if (turn != _turn || (quiet && state is DataReady)) return;
      state = DataFailed(e.message);
    }
    notifyListeners();
  }
}

const activeStates = ['BOOKED', 'CONFIRMED', 'RESCHEDULED', 'DISRUPTED'];

/// Whether a visit is still ahead: a queue place stays ahead until its
/// arrival window closes, not only until it opens.
bool isAhead(Appointment a, DateTime at) => (a.sessionId != null ? a.endAt : a.startAt).isAfter(at);

/// The visit happening now, then those booked and still ahead, soonest first.
List<Appointment> upcoming(List<Appointment> all, [DateTime? now]) {
  final at = now ?? DateTime.now();
  int first(Appointment a) => happening(a, at) ? 0 : 1;
  return all.where((a) => happening(a, at) || (activeStates.contains(a.state) && isAhead(a, at))).toList()
    ..sort((a, b) => first(a) != first(b) ? first(a) - first(b) : a.startAt.compareTo(b.startAt));
}

/// Checked in or with the clinician, today: the visit is happening, whatever its time says.
bool happening(Appointment a, DateTime now) =>
    const ['ARRIVED', 'IN_CONSULTATION'].contains(a.state) &&
    ClinicClock.isoDate(a.startAt) == ClinicClock.isoDate(now);

/// Everything over, most recent first: its time has gone, or it was cancelled
/// or closed before it came.
List<Appointment> past(List<Appointment> all, [DateTime? now]) {
  final current = upcoming(all, now).toSet();
  return all.where((a) => !current.contains(a)).toList()..sort((a, b) => b.startAt.compareTo(a.startAt));
}

/// When a visit's text reminder goes out, or null when it was booked too late for one.
DateTime? reminderAt(Appointment a, [int leadHours = 24]) {
  final fires = a.startAt.subtract(Duration(hours: leadHours));
  return a.createdAt.isAfter(fires) ? null : fires;
}

/// Visits whose time no longer works, soonest first, including one whose old
/// time went by today: a new one can still be chosen (FR-STF-10).
List<Appointment> needingNewTime(List<Appointment> all) =>
    all.where((a) => a.state == 'DISRUPTED').toList()..sort((a, b) => a.startAt.compareTo(b.startAt));

/// Whether the patient may choose this visit's time themselves; otherwise the unit sets it.
bool choosesOwnTime(AppointmentType? type) => type?.bookableBy != 'STAFF';

/// The clinic's clock: the region pack's timezone, Africa/Douala, which is
/// UTC+1 all year. A patient abroad still sees the time the clinic expects.
abstract final class ClinicClock {
  static const _cameroon = Duration(hours: 1);
  static Duration _offset = _cameroon;
  static Duration get offset => _offset;

  /// Puts the hospital where it is mid-morning now, for tests whose day has
  /// visits both before and after this minute. Call the answer to put it back.
  @visibleForTesting
  static void Function() midMorning() {
    _offset = _cameroon + Duration(hours: 10 - local(DateTime.now()).hour);
    return () => _offset = _cameroon;
  }

  static List<String> get _weekdays => [tr('Mon'), tr('Tue'), tr('Wed'), tr('Thu'), tr('Fri'), tr('Sat'), tr('Sun')];
  static List<String> get _months => [
    tr('Jan'),
    tr('Feb'),
    tr('Mar'),
    tr('Apr'),
    tr('May'),
    tr('Jun'),
    tr('Jul'),
    tr('Aug'),
    tr('Sep'),
    tr('Oct'),
    tr('Nov'),
    tr('Dec'),
  ];

  static DateTime local(DateTime instant) => instant.toUtc().add(offset);
  static String two(int n) => n.toString().padLeft(2, '0');

  static String time(DateTime i) {
    final l = local(i);
    return '${two(l.hour)}:${two(l.minute)}';
  }

  /// "Tue 29 Sep", as the Rev A frames write it.
  static String day(DateTime i) {
    final l = local(i);
    return '${_weekdays[l.weekday - 1]} ${l.day} ${_months[l.month - 1]}';
  }

  static String month(DateTime i) => _months[local(i).month - 1].toUpperCase();
  static String date(DateTime i) => two(local(i).day);
  static String isoDate(DateTime i) {
    final l = local(i);
    return '${l.year}-${two(l.month)}-${two(l.day)}';
  }

  /// "Thursday 1 October 2026".
  static String long(DateTime i) {
    final days = [
      tr('Monday'),
      tr('Tuesday'),
      tr('Wednesday'),
      tr('Thursday'),
      tr('Friday'),
      tr('Saturday'),
      tr('Sunday'),
    ];
    final months = [
      tr('January'),
      tr('February'),
      tr('March'),
      tr('April'),
      tr('May'),
      tr('June'),
      tr('July'),
      tr('August'),
      tr('September'),
      tr('October'),
      tr('November'),
      tr('December'),
    ];
    final l = local(i);
    return '${days[l.weekday - 1]} ${l.day} ${months[l.month - 1]} ${l.year}';
  }

  static String weekday(DateTime i) => _weekdays[local(i).weekday - 1];

  /// "September 2026".
  static String monthYear(DateTime i) {
    final l = local(i);
    return '${long(i).split(' ')[2]} ${l.year}';
  }

  /// A clinic date (yyyy-mm-dd) as the instant of its local noon, for formatting.
  static DateTime onDate(String date) => DateTime.parse('${date}T11:00:00Z');

  static String shiftDate(String date, int days) => isoDate(onDate(date).add(Duration(days: days)));

  /// The day in as few words as it takes: "Today", "Tomorrow", else "Fri 25 Dec".
  static String near(DateTime i, [DateTime? now]) => switch (daysOff(i, now)) {
    0 => tr('Today'),
    1 => tr('Tomorrow'),
    _ => day(i),
  };

  /// How many calendar days from today a moment is, at the hospital.
  static int daysOff(DateTime i, [DateTime? now]) {
    DateTime midnight(DateTime d) => DateTime.parse('${isoDate(d)}T00:00:00Z');
    return midnight(i).difference(midnight(now ?? DateTime.now())).inDays;
  }
}

/// A wait, short enough for a stat: "~45m", then "~1h 20m" from an hour,
/// then "~2d" from a day. Minutes stop at 59, so nobody reads "~240m".
String shortWait(int minutes) {
  if (minutes < 60) return '~${minutes}m';
  if (minutes < 24 * 60) {
    final rest = minutes % 60;
    return rest == 0 ? '~${minutes ~/ 60}h' : '~${minutes ~/ 60}h ${rest}m';
  }
  return '~${(minutes / (24 * 60)).round()}d';
}

/// "2 days", "Tomorrow", "3 h", "20 min", "Now": how long until an instant.
String until(DateTime instant, [DateTime? now]) {
  final at = now ?? DateTime.now();
  final minutes = (instant.difference(at).inSeconds / 60).round();
  final days = DateTime.parse(ClinicClock.isoDate(instant)).difference(DateTime.parse(ClinicClock.isoDate(at))).inDays;
  if (days >= 2) return tr('{0} days', [days]);
  if (days == 1) return tr('Tomorrow');
  if (minutes >= 60) return '${(minutes / 60).round()} h';
  return minutes > 0 ? tr('{0} min', [minutes]) : tr('Now');
}

String initials(String? a, String? b) =>
    [a, b].whereType<String>().where((s) => s.trim().isNotEmpty).map((s) => s.trim()[0].toUpperCase()).join();

enum Tone { confirmed, awaiting, cancelled, neutral }

/// What a patient reads for each state, as web/src/patient/data.tsx says it.
(String, Tone) stateLabel(String state) => switch (state) {
  'REQUESTED' => (tr('Closed'), Tone.neutral),
  'DECLINED' => (tr('Declined'), Tone.cancelled),
  'BOOKED' || 'CONFIRMED' => (tr('Confirmed'), Tone.confirmed),
  'RESCHEDULED' => (tr('Moved'), Tone.confirmed),
  'DISRUPTED' => (tr('New time needed'), Tone.awaiting),
  'ARRIVED' => (tr('Checked in'), Tone.confirmed),
  'IN_CONSULTATION' => (tr('In consultation'), Tone.confirmed),
  'COMPLETED' || 'AWAITING_FEEDBACK' => (tr('Attended'), Tone.neutral),
  'CLINIC_CANCELLED' => (tr('Cancelled by the hospital'), Tone.cancelled),
  'PATIENT_CANCELLED' => (tr('Cancelled'), Tone.cancelled),
  'NO_SHOW' => (tr('Missed'), Tone.awaiting),
  _ => (state, Tone.neutral),
};

Map<String, String> get seniorityLabel => {
  'SENIOR': tr('Senior'),
  'EXPERIENCED': tr('Experienced'),
  'ESTABLISHED': tr('Established'),
  'RECENT': tr('Recently qualified'),
};
