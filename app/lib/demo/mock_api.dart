/// A stand-in for the Atria API in the demo build, ported from the web's
/// development preview (web/src/dev/mockApi.ts) so both clients show the same
/// invented hospital, the same people and the same behaviour.
///
/// It answers in the shapes of spec/openapi/atria.yaml and keeps bookings,
/// cancellations, queue tickets, time off and the rest in memory. Every name is
/// invented, and every phone number is a fictional 555-01xx or +237 6000 number.
/// Hospital time is UTC+1 all year (Africa/Douala has no daylight saving).
library;

import 'dart:convert';
import 'dart:math' as math;

import '../api/api.dart';
import '../generated/hospital.dart';
import '../patient/data.dart' show ClinicClock;
import '../staff/audit_rules.dart' show capital, didWords;
import 'mock_feedback.dart';
import 'mock_payments.dart';

Duration get _offset => ClinicClock.offset;
const _day = Duration(days: 1);
const _grid = 10;

List<Map<String, dynamic>> _list(Object? v) => (v as List? ?? const []).cast<Map<String, dynamic>>();

/// An instant as the API writes it: whole seconds, Z.
String iso(DateTime instant) {
  final u = instant.toUtc();
  String two(int n) => n.toString().padLeft(2, '0');
  return '${u.year.toString().padLeft(4, '0')}-${two(u.month)}-${two(u.day)}T${two(u.hour)}:${two(u.minute)}:${two(u.second)}Z';
}

/// yyyy-mm-dd of an instant on the clinic's calendar.
String clinicDate(Object instant) {
  final at = instant is DateTime ? instant : DateTime.parse('$instant');
  return iso(at.toUtc().add(_offset)).substring(0, 10);
}

String _shiftDate(String date, int days) => clinicDate(DateTime.parse('${date}T12:00:00Z').add(_day * days));

/// 0 for Monday, as opening hours are keyed.
int _weekday(String date) => DateTime.parse('${date}T12:00:00Z').weekday - 1;

/// A clinic-local wall time, days from today, as a UTC instant.
DateTime _local(num daysFromToday, int hour, [int minute = 0]) {
  final now = DateTime.now().toUtc().add(_offset);
  return DateTime.utc(now.year, now.month, now.day + daysFromToday.toInt(), hour, minute).subtract(_offset);
}

String _fold(String text) => text.toLowerCase().replaceAll(RegExp('[^a-z0-9 ]'), '').trim();

class MockHospital {
  MockHospital() {
    _build();
  }

  final _random = math.Random();

  late final List<Map<String, dynamic>> clinics;
  late final List<Map<String, dynamic>> clinicians;
  late final List<Map<String, dynamic>> types;

  /// Intake forms (atria.data.intake), each at version 1, and the care
  /// context patients have given (services/booking/care.py), in memory.
  late final List<Map<String, dynamic>> intakeForms = [
    for (final f in _list(hospitalSpec['intakeForms']))
      {
        'intakeFormId': f['intakeFormId'],
        'name': f['name'],
        'version': 1,
        'fields': jsonDecode(jsonEncode(f['fields'])),
      },
  ];
  final careContexts = <String, Map<String, dynamic>>{};

  /// What happened to each visit since the demo opened, newest last.
  final _happened = <String, List<Map<String, dynamic>>>{};

  /// What was said of a visit, how its fee stands, and a doctor free sooner.
  final feedback = <String, Map<String, dynamic>>{};
  final payments = <String, Map<String, dynamic>>{};

  late final takings = MockTakings(this);
  late final said = MockFeedback(this);

  /// Whose visits a patient's request is about: their own, or their child's (ADR 0039).
  String asked = 'pp-preview';

  /// How each visit stood before the last thing recorded about it, for taking that back.
  final _before = <String, String>{};
  final invites = <String, Map<String, dynamic>>{};

  Map<String, dynamic>? formOf(Object? typeId) {
    final id = types.where((t) => t['appointmentTypeId'] == typeId).firstOrNull?['intakeFormId'];
    return intakeForms.where((f) => f['intakeFormId'] == id).firstOrNull;
  }

  late final Map<String, dynamic> tenant;
  late final List<Map<String, dynamic>> feeBands;
  final regionPack = {
    'code': 'CM',
    'currency': 'XAF',
    'dialCode': '+237',
    'languages': ['fr', 'en'],
    'timezone': 'Africa/Douala',
    'allowsRatingFeeLink': false,
  };

  /// The people on the staff side's lists. Invented, like everything here.
  final Map<String, Map<String, String?>> patients = {
    'pp-preview': {'givenName': 'Amina', 'familyName': 'Ngo'},
    'pp-tagne': {'givenName': 'Brice', 'familyName': 'Tagne'},
    'pp-ekambi': {'givenName': 'Chantal', 'familyName': 'Ekambi'},
    'pp-foka': {'givenName': 'Didier', 'familyName': 'Foka'},
    'pp-nana': {'givenName': 'Estelle', 'familyName': 'Nana'},
    'pp-mvondo': {'givenName': 'Fabrice', 'familyName': 'Mvondo'},
    'pp-atangana': {'givenName': 'Gisele', 'familyName': 'Atangana'},
    'pp-kamga': {'givenName': 'Herve', 'familyName': 'Kamga'},
    'pp-beyala': {'givenName': 'Ines', 'familyName': 'Beyala'},
    'pp-essomba': {'givenName': 'Joel', 'familyName': 'Essomba'},
  };

  late final List<Map<String, dynamic>> register;
  var _registerNext = 300;
  final List<Map<String, dynamic>> sessions = [];
  final List<Map<String, dynamic>> _todayQueue = [];

  /// Changes to the signed-in doctor's hours they have not read yet.
  final List<Map<String, dynamic>> hoursChanges = [];
  final List<Map<String, dynamic>> appointments = [];
  final Map<String, Map<String, dynamic>> _availability = {};
  var _sequence = 4821;
  var _conflictShown = false;
  late final List<Map<String, dynamic>> _audit;

  void _build() {
    final spec = hospitalSpec;
    final hospital = spec['hospital'] as Map<String, dynamic>;
    final units = _list(spec['units']);
    const blocks = 'ABCD';
    const lines = ['blue', 'green', 'yellow', 'red'];
    clinics = [
      for (var i = 0; i < units.length; i++)
        {
          'clinicId': units[i]['clinicId'],
          'name': units[i]['name'],
          'address': hospital['address'],
          'phone': '+1 202 555 01${(47 + i).toString().padLeft(2, '0')}',
          'description': units[i]['description'],
          'services': [...units[i]['services'] as List],
          'openingHours': Map<String, dynamic>.of(units[i]['openingHours'] as Map<String, dynamic>),
          // An invented site plan: blocks A to D around the main gate, three
          // units a block, so the hospital map has something to draw.
          'location': {
            'building': 'Block ${blocks[(i ~/ 3) % 4]}',
            'floor': i % 3 == 0 ? 'Ground floor' : (i % 3 == 1 ? 'First floor' : 'Ground floor, east wing'),
            'directions':
                'From the main gate, follow the ${lines[(i ~/ 3) % 4]} line to Block ${blocks[(i ~/ 3) % 4]}.',
            'lat': (4.1532 + ((i ~/ 3) % 2) * 0.0011 - (i % 3) * 0.00022).toStringAsFixed(6),
            'lng': (9.2406 + (i ~/ 6) * 0.0014 + (i % 3) * 0.00035).toStringAsFixed(6),
          },
        },
    ];
    String band(int year) {
      final years = DateTime.now().toUtc().year - year;
      return years >= 20 ? 'SENIOR' : (years >= 10 ? 'EXPERIENCED' : (years >= 3 ? 'ESTABLISHED' : 'RECENT'));
    }

    clinicians = [
      for (final c in _list(spec['clinicians']))
        {
          'clinicianProfileId': 's-${(c['familyName'] as String).toLowerCase()}',
          'clinicId': c['clinicId'],
          'givenName': c['givenName'],
          'familyName': c['familyName'],
          'specialty': c['specialty'],
          'qualifications': <String>[],
          'registrationYear': c['registrationYear'],
          'seniorityBand': band(c['registrationYear'] as int),
          'languages': [...c['languages'] as List],
        },
    ];
    types = [
      for (final t in _list(spec['appointmentTypes']))
        {
          'appointmentTypeId': t['appointmentTypeId'],
          'code': t['code'],
          'name': t['name'],
          'serviceLine': t['serviceLine'],
          'durationUnits': t['durationUnits'],
          'bufferUnits': t['bufferUnits'],
          'bookableBy': t['bookableBy'],
          'clinicIds': t['clinicIds'] == null ? null : [...t['clinicIds'] as List],
          'feeBandId': t['feeBandId'],
          'intakeFormId': t['intakeFormId'],
          'minNoticeMinutes': 30,
          'maxAdvanceDays': 60,
          'cancellationWindowMinutes': 1440,
          'active': true,
        },
    ];
    final settings = spec['tenantSettings'] as Map<String, dynamic>;
    tenant = {
      'tenantId': 't-cm-001',
      'name': hospital['name'],
      'regionPackCode': 'CM',
      ...settings,
      'languages': [...settings['languages'] as List],
      'firstAppointmentAt': '2026-09-19T08:12:40Z',
    };
    feeBands = [
      for (final b in _list(spec['feeBands']))
        {...b, 'scheduleReference': 'Atria fair rates, 2026-09-26', 'effectiveFrom': '2026-09-26'},
    ];

    final ids = patients.keys.toList();
    register = [
      for (var i = 0; i < ids.length; i++)
        {
          'patientProfileId': ids[i],
          ...patients[ids[i]]!,
          'phoneE164': '+1202555${1100 + i * 7}',
          'patientNumber': 'DEM-${(120 + i * 13).toString().padLeft(6, '0')}',
          'dateOfBirth':
              '${1958 + ((i * 7) % 60)}-${(1 + (i % 12)).toString().padLeft(2, '0')}-${(3 + i).toString().padLeft(2, '0')}',
          'email': i == 0 ? 'amina.ngo@example.com' : null,
          'preferredLanguage': i % 3 == 0 ? 'fr' : 'en',
          'hasAccount': i.isEven,
          'phoneVerified': i.isEven,
          'emailVerified': i == 0,
          'source': i.isEven ? 'SELF' : 'DESK',
          'createdAt': '2026-09-19T08:12:40Z',
        },
    ];

    // Sessions and the outpatient queue: this morning and afternoon, and the week ahead.
    for (var d = 0; d < 7; d++) {
      final date = clinicDate(DateTime.now().toUtc().add(_day * d));
      final weekday = _weekday(date);
      // Sundays are closed, except today, so the demo always has a queue to show.
      if (weekday == 6 && d > 0) continue;
      final spans = weekday == 5 ? [('08:00', '12:00', 2)] : [('07:30', '12:00', 3), ('13:00', '16:30', 2)];
      for (final (start, end, rostered) in spans) {
        final hours = (_minutes(end) - _minutes(start)) / 60;
        sessions.add({
          'sessionId': 'se-$date-${start.replaceAll(':', '')}',
          'clinicId': 'u-rhb-opd',
          'sessionDate': date,
          'startTime': start,
          'endTime': end,
          'rosteredClinicianCount': rostered,
          'expectedThroughputPerHour': '4.5',
          'actualThroughputPerHour': null,
          'capacity': (hours * rostered * 4.5).floor(),
          'issuedTickets': d == 0 ? 14 : math.max(0, 9 - d * 2),
          'status': d == 0 && start == '07:30' ? 'RUNNING' : 'OPEN',
        });
      }
    }
    final names = patients.keys.toList();
    final first = sessions.firstOrNull;
    if (first != null) {
      for (var n = 1; n <= (first['issuedTickets'] as int); n++) {
        final window = _sessionStart(first).add(Duration(minutes: (n - 1) * 13 - 10));
        _todayQueue.add({
          'appointmentId': 'a-q$n',
          'reference': 'APT-Q${1000 + n}',
          'tenantId': 't-cm-001',
          'clinicId': 'u-rhb-opd',
          'patientProfileId': names[n % names.length],
          'appointmentTypeId': 'at-gen-consult',
          'clinicianProfileId': n <= 3 ? ['s-mbua', 's-nkwelle', 's-fomum'][n - 1] : null,
          'sessionId': first['sessionId'],
          'position': n,
          'startAt': iso(window),
          'endAt': iso(window.add(const Duration(minutes: 30))),
          // Places 4 to 7 have windows around now, so there is always someone due.
          'arrivalWindowStart': iso(n >= 4 && n <= 7 ? _aroundNow(n, -14) : window),
          'arrivalWindowEnd': iso(n >= 4 && n <= 7 ? _aroundNow(n, 16) : window.add(const Duration(minutes: 30))),
          // Place 4 booked online and is not here yet while 5 and 6 are: the case ADR 0022 is about.
          'state': n <= 2
              ? 'COMPLETED'
              : n == 3
              ? 'IN_CONSULTATION'
              : n == 5 || n == 6
              ? 'ARRIVED'
              : 'BOOKED',
          'channel': n % 3 == 0 ? 'WALK_IN' : 'ONLINE',
          'bookedByRole': n % 3 == 0 ? 'RECEPTIONIST' : null,
          'version': 1,
          'createdAt': iso(DateTime.now().toUtc().subtract(Duration(hours: n))),
        });
      }
    }

    const desk = (role: 'RECEPTIONIST', channel: 'WALK_IN');
    void add(
      String clinician,
      String type,
      DateTime start,
      String state,
      num createdDaysAgo, {
      String? patient,
      ({String role, String channel})? by,
      String? channel,
    }) => appointments.add(
      _appointment(
        clinician,
        type,
        start,
        state,
        createdDaysAgo,
        patient: patient,
        bookedByRole: by?.role,
        channel: channel ?? by?.channel,
      ),
    );
    // The patient demo's own visits.
    add('s-mbarga', 'at-spec-first', _local(2, 10), 'BOOKED', 1);
    add('s-bello', 'at-spec-follow', _local(8, 14, 20), 'BOOKED', 3);
    // Leave took this one away, so the patient is asked to choose again.
    add('s-tchoupo', 'at-spec-first', _local(4, 9), 'DISRUPTED', 6);
    add('s-nkoulou', 'at-spec-first', _local(-20, 9), 'COMPLETED', 27);
    add('s-fonkou', 'at-spec-first', _local(-5, 11, 30), 'PATIENT_CANCELLED', 12);
    // A day at the Medical Unit, for the staff side.
    add('s-tabi', 'at-spec-follow', _local(0, 8, 30), 'BOOKED', 3, patient: 'pp-tagne');
    add('s-nkoulou', 'at-spec-first', _local(0, 9), 'BOOKED', 10, patient: 'pp-ekambi');
    add('s-bello', 'at-spec-follow', _local(0, 9, 40), 'PATIENT_CANCELLED', 5, patient: 'pp-foka');
    add('s-tabi', 'at-spec-first', _local(0, 10, 30), 'BOOKED', 2, patient: 'pp-nana', by: desk);
    add(
      's-nkoulou',
      'at-spec-follow',
      _local(0, 11, 20),
      'BOOKED',
      .5,
      patient: 'pp-mvondo',
      by: desk,
      channel: 'PHONE',
    );
    add('s-bello', 'at-spec-first', _local(0, 13, 30), 'BOOKED', 6, patient: 'pp-atangana');
    add('s-tabi', 'at-spec-follow', _local(0, 14, 20), 'CLINIC_CANCELLED', 4, patient: 'pp-kamga');
    add('s-nkoulou', 'at-spec-first', _local(0, 15), 'BOOKED', 1, patient: 'pp-beyala');
    add('s-bello', 'at-spec-follow', _local(0, 16, 10), 'BOOKED', 2, patient: 'pp-essomba', by: desk);
    add('s-tabi', 'at-spec-follow', _local(1, 9, 20), 'BOOKED', 4, patient: 'pp-ekambi');
    add('s-nkoulou', 'at-spec-first', _local(1, 11), 'BOOKED', 2, patient: 'pp-foka');
    add('s-bello', 'at-spec-first', _local(1, 14), 'BOOKED', 3, patient: 'pp-nana', by: desk);
    add('s-tabi', 'at-spec-first', _local(-1, 10), 'BOOKED', 6, patient: 'pp-beyala');
    add('s-nkoulou', 'at-spec-follow', _local(-1, 15, 30), 'BOOKED', 3, patient: 'pp-tagne');
    add('s-tabi', 'at-spec-follow', _local(3, 8, 40), 'BOOKED', 2, patient: 'pp-atangana');
    add('s-bello', 'at-spec-first', _local(4, 10, 20), 'BOOKED', 1, patient: 'pp-kamga', by: desk);

    _audit = _auditEntries();
  }

  static int _minutes(String clock) => int.parse(clock.substring(0, 2)) * 60 + int.parse(clock.substring(3, 5));

  static DateTime _sessionStart(Map<String, dynamic> s) =>
      DateTime.parse('${s['sessionDate']}T${s['startTime']}:00Z').subtract(_offset);

  Map<String, dynamic> _appointment(
    String clinician,
    String type,
    DateTime start,
    String state,
    num createdDaysAgo, {
    String? patient,
    String? bookedByRole,
    String? channel,
  }) {
    final clinic = clinicians.where((c) => c['clinicianProfileId'] == clinician).firstOrNull?['clinicId'];
    final units = types.where((t) => t['appointmentTypeId'] == type).firstOrNull?['durationUnits'] as int? ?? 3;
    _sequence += 137;
    return {
      'appointmentId': 'a-$_sequence',
      'reference': 'APT-$_sequence',
      'tenantId': 't-cm-001',
      'clinicId': clinic,
      'patientProfileId': patient ?? 'pp-preview',
      'appointmentTypeId': type,
      'clinicianProfileId': clinician,
      'sessionId': null,
      'startAt': iso(start),
      'endAt': iso(start.add(Duration(minutes: units * _grid))),
      'state': state,
      'channel': channel ?? 'WEB',
      'bookedByPersonId': 'p-preview',
      'bookedByRole': bookedByRole ?? 'PATIENT',
      'referralId': null,
      'careContextId': null,
      'version': 1,
      'createdAt': iso(DateTime.now().toUtc().subtract(Duration(minutes: (createdDaysAgo * 24 * 60).round()))),
    };
  }

  Map<String, dynamic> _named(Iterable<Map<String, dynamic>> found) => {
    for (final a in found)
      '${a['patientProfileId']}': patients['${a['patientProfileId']}'] ?? {'givenName': null, 'familyName': null},
  };

  static int _byStart(Map<String, dynamic> a, Map<String, dynamic> b) => '${a['startAt']}'.compareTo('${b['startAt']}');

  /// A few starts each day look taken, the same ones every time.
  static bool _looksTaken(String clinician, DateTime start) {
    var hash = 0;
    for (final unit in '$clinician${start.millisecondsSinceEpoch}'.codeUnits) {
      hash = (hash * 31 + unit).toSigned(32);
    }
    return hash.abs() % 5 == 0;
  }

  List<Map<String, String>> freeStarts(String clinicianId, String date, String typeId) {
    final clinician = clinicians.where((c) => c['clinicianProfileId'] == clinicianId).firstOrNull;
    final clinic = clinics.where((c) => c['clinicId'] == clinician?['clinicId']).firstOrNull;
    final type = types.where((t) => t['appointmentTypeId'] == typeId).firstOrNull;
    if (clinician == null || clinic == null || type == null) return [];
    final hours = (clinic['openingHours'] as Map)['${_weekday(date)}'] as Map?;
    if (hours == null) return [];
    DateTime at(String clock) =>
        DateTime.parse('${date}T00:00:00Z').add(Duration(minutes: _minutes(clock))).subtract(_offset);
    final units = type['durationUnits'] as int? ?? 0;
    if (units == 0) return [];
    final held = Duration(minutes: (units + (type['bufferUnits'] as int? ?? 0)) * _grid);
    final slots = <Map<String, String>>[];
    final notice = DateTime.now().toUtc().add(Duration(minutes: type['minNoticeMinutes'] as int? ?? 0));
    for (
      var start = at(hours['start'] as String);
      !start.add(held).isAfter(at(hours['end'] as String));
      start = start.add(const Duration(minutes: _grid * 3))
    ) {
      if (start.isBefore(notice)) continue;
      if (_looksTaken(clinicianId, start)) continue;
      final clash = appointments.any(
        (a) =>
            a['clinicianProfileId'] == clinicianId &&
            a['state'] == 'BOOKED' &&
            DateTime.parse('${a['startAt']}').difference(start).abs() < held,
      );
      if (clash) continue;
      slots.add({'startAt': iso(start), 'endAt': iso(start.add(Duration(minutes: units * _grid)))});
    }
    return slots;
  }

  Map<String, dynamic> _sessionView(Map<String, dynamic> s) => {
    ...s,
    'taken': s['issuedTickets'],
    'remaining': math.max(0, (s['capacity'] as int) - (s['issuedTickets'] as int)),
    'partOfDay': int.parse((s['startTime'] as String).substring(0, 2)) < 12 ? 'MORNING' : 'AFTERNOON',
  };

  static DateTime _aroundNow(int place, int minutes) =>
      DateTime.now().toUtc().add(Duration(minutes: (place - 4) * 6 + minutes));

  // -------------------------------------------------- the queue's rules (ADR 0022)

  /// Today's queue, for a test to stand as it needs.
  List<Map<String, dynamic>> get todayQueue => _todayQueue;

  /// Answers to the privacy notice given at the desk, by record (ADR 0044).
  final notices = <String, Map<String, dynamic>>{};

  /// The adult each child is linked to, by the child's record (ADR 0039).
  final guardians = <String, Map<String, dynamic>>{};

  Map<String, dynamic> _noticeAt(String answer, String language) => {
    'answer': answer,
    'language': language,
    'how': 'DESK',
    'answeredBy': 'PATIENT',
    'askedBy': 'Nadine Fotso',
    'at': iso(DateTime.now()),
  };

  static bool _underAge(Map<String, dynamic> r) {
    final born = DateTime.tryParse('${r['dateOfBirth'] ?? ''}');
    final now = DateTime.now();
    return born != null && DateTime(born.year + 18, born.month, born.day).isAfter(now);
  }

  /// The queue's rules, by the level that set them.
  final policies = <String, Map<String, Object>>{'tenant': {}, 'unit': {}, 'session': {}};

  /// The rules in force and the level that set each, the most specific winning
  /// (core/queue.py, resolve_policy).
  Map<String, dynamic> _policy({bool session = true}) {
    final values = <String, dynamic>{
      'holdMinutes': 5,
      'lateGraceMinutes': 15,
      'maxBypass': 1,
      'inviteLeadMinutes': 5,
      'inviteFanout': 3,
      'inviteOpenMinutes': 20,
      'earlyCallInvites': 'desk',
    };
    final source = {for (final name in values.keys) name: 'default'};
    for (final level in ['tenant', 'unit', if (session) 'session']) {
      policies[level]!.forEach((name, value) {
        values[name] = value;
        source[name] = level;
      });
    }
    return {...values, 'source': source};
  }

  void _setPolicy(String level, Map<String, dynamic> body) => body.forEach(
    (name, value) => value == null ? policies[level]!.remove(name) : policies[level]![name] = value as Object,
  );

  static bool _waits(Map<String, dynamic> t) => const ['BOOKED', 'CONFIRMED', 'RESCHEDULED'].contains(t['state']);
  static DateTime? _when(Map<String, dynamic> t, String field) => DateTime.tryParse('${t[field] ?? ''}');
  static int _place(Map<String, dynamic> t) => t['position'] as int? ?? 0;

  bool _late(Map<String, dynamic> t, DateTime now) {
    final policy = _policy();
    final end = _when(t, 'arrivalWindowEnd'), held = _when(t, 'holdStartedAt');
    final seen = _when(t, 'arrivedAt') ?? now;
    if (end != null && seen.isAfter(end.add(Duration(minutes: policy['lateGraceMinutes'] as int)))) return true;
    return held != null && !now.isBefore(held.add(Duration(minutes: policy['holdMinutes'] as int)));
  }

  /// Who a free doctor takes now, whom that goes ahead of, or for whom they wait.
  ({Map<String, dynamic>? call, List<Map<String, dynamic>> passes, Map<String, dynamic>? hold}) _nextCall(
    List<Map<String, dynamic>> tickets,
    DateTime now, {
    bool override = false,
  }) {
    int rank(Map<String, dynamic> t) => (t['urgent'] == true ? 0 : (_late(t, now) ? 2 : 1)) * 1000000 + _place(t);
    final here = tickets.where((t) => t['state'] == 'ARRIVED').toList()..sort((a, b) => rank(a).compareTo(rank(b)));
    if (here.isEmpty) return (call: null, passes: const [], hold: null);
    final first = here.first;
    if (first['urgent'] == true || _late(first, now)) return (call: first, passes: const [], hold: null);
    final policy = _policy();
    final passes = <Map<String, dynamic>>[], blocking = <Map<String, dynamic>>[];
    for (final t in tickets) {
      if (!_waits(t) || _place(t) >= _place(first)) continue;
      if ((_when(t, 'arrivalWindowStart')?.isAfter(now) ?? true) || _late(t, now)) continue;
      final passed = t['bypassCount'] as int? ?? 0;
      (override || passed < (policy['maxBypass'] as int) ? passes : blocking).add(t);
    }
    if (blocking.isEmpty) return (call: first, passes: passes, hold: null);
    final held = (blocking..sort((a, b) => _place(a).compareTo(_place(b)))).first;
    final since = _when(held, 'holdStartedAt') ?? now;
    held['holdStartedAt'] = iso(since);
    return (
      call: null,
      passes: const [],
      hold: {
        'appointmentId': held['appointmentId'],
        'position': held['position'],
        'until': iso(since.add(Duration(minutes: policy['holdMinutes'] as int))),
        'running': true,
      },
    );
  }

  /// Whom the desk may ask to come sooner: nobody here, a doctor free, never asked before.
  List<Map<String, dynamic>> _invitable(List<Map<String, dynamic>> tickets, int doctors) {
    final out = tickets
        .where((t) => const ['open', 'accepted'].contains(invites[t['appointmentId']]?['status']))
        .length;
    final room = (_policy()['inviteFanout'] as int) - out;
    if (room <= 0 || tickets.any((t) => t['state'] == 'ARRIVED')) return const [];
    if (tickets.where((t) => t['state'] == 'IN_CONSULTATION').length >= doctors) return const [];
    final waiting = tickets.where((t) => _waits(t) && invites[t['appointmentId']] == null).toList()
      ..sort((a, b) => _place(a).compareTo(_place(b)));
    return waiting.take(room).toList();
  }

  Map<String, dynamic>? _deskFee(Object? typeId) {
    final type = types.where((t) => t['appointmentTypeId'] == typeId).firstOrNull;
    final band = feeBands.where((b) => b['feeBandId'] == type?['feeBandId']).firstOrNull;
    return band == null ? null : {'amountMinor': band['baseAmountMinor'], 'currency': 'XAF'};
  }

  Map<String, dynamic> _liveQueue(Map<String, dynamic> session, List<Map<String, dynamic>> tickets) {
    final now = DateTime.now().toUtc();
    final next = _nextCall(tickets, now);
    int count(List<String> states) => tickets.where((t) => states.contains(t['state'])).length;
    final opens = _sessionStart(session);
    final closes = opens.add(
      Duration(minutes: _minutes('${session['endTime']}') - _minutes('${session['startTime']}')),
    );
    final open = (now.isBefore(closes) ? now : closes).difference(opens).inMinutes / 60;
    final seen = count(['COMPLETED', 'AWAITING_FEEDBACK']);
    final policy = _policy();
    const minutes = 15;
    return {
      ..._sessionView(session),
      'appointments': [
        for (final t in tickets)
          {
            ...t,
            'due': _waits(t) && !(_when(t, 'arrivalWindowStart')?.isAfter(now) ?? true),
            'late': (_waits(t) || t['state'] == 'ARRIVED') && _late(t, now),
            'bypassCount': t['bypassCount'] ?? 0,
            'urgent': t['urgent'] == true,
            'invite': invites[t['appointmentId']],
            'fee': _deskFee(t['appointmentTypeId']),
          },
      ],
      'patients': patients,
      'walkInFee': _deskFee('at-gen-consult'),
      'callPreview': {
        'candidate': next.call?['appointmentId'],
        'bypassed': [
          for (final p in next.passes)
            {'appointmentId': p['appointmentId'], 'position': p['position'], 'windowEnd': p['arrivalWindowEnd']},
        ],
        'hold': next.hold,
        'expectedConsultMinutes': minutes,
        'wouldBreachWindow': next.passes.any(
          (p) => now.add(const Duration(minutes: minutes)).isAfter(_when(p, 'arrivalWindowEnd') ?? now),
        ),
      },
      'heldPhone': next.hold == null ? null : '+237691000004',
      'policy': policy,
      'invites': {
        'mode': policy['earlyCallInvites'],
        'fanout': policy['inviteFanout'],
        'openMinutes': policy['inviteOpenMinutes'],
        'open': tickets.where((t) => invites[t['appointmentId']]?['status'] == 'open').length,
        'eligible': [for (final t in _invitable(tickets, session['rosteredClinicianCount'] as int)) t['appointmentId']],
      },
      'waiting': tickets.where(_waits).length,
      'arrived': count(['ARRIVED']),
      'inConsultation': count(['IN_CONSULTATION']),
      'seen': seen,
      'plannedPerHour': 4.5 * (session['rosteredClinicianCount'] as int),
      'actualPerHour': open >= .25 ? (seen / open * 100).round() / 100 : null,
    };
  }

  Map<String, dynamic> _settingsOverview() => {
    'tenant': {
      ...tenant,
      'regionPackLocked': tenant['firstAppointmentAt'] != null,
      'lockReason': tenant['firstAppointmentAt'] != null
          ? 'Locked since the first appointment on 19 September 2026. Bookings were made against this pack\'s currency, phone rules and clock.'
          : null,
    },
    'regionPack': regionPack,
    'clinics': clinics,
    'appointmentTypes': types,
    'feeBands': feeBands,
  };

  String _hex(int length) => List.generate(length, (_) => _random.nextInt(16).toRadixString(16)).join();

  /// The unit's opening hours, by weekday, as a clinician without hours of
  /// their own follows them.
  Map<String, dynamic> _unitHours(String clinician) {
    final unit = clinicians.where((c) => c['clinicianProfileId'] == clinician).firstOrNull?['clinicId'];
    final hours = clinics.where((c) => c['clinicId'] == unit).firstOrNull?['openingHours'] as Map? ?? const {};
    return {
      for (final e in hours.entries)
        if (e.value != null) '${e.key}': e.value,
    };
  }

  /// A clinician's own hours and time off. A unit's second doctor has an hour
  /// blocked today and its third is on leave, so the lists have each of them.
  Map<String, dynamic> _heldFor(String id) => _availability.putIfAbsent(id, () {
    final unit = clinicians.where((c) => c['clinicianProfileId'] == id).firstOrNull?['clinicId'];
    final at = clinicians.where((c) => c['clinicId'] == unit).toList().indexWhere((c) => c['clinicianProfileId'] == id);
    final today = clinicDate(DateTime.now());
    Map<String, dynamic> off(String kind, String from, String to, String? start, String? end, String reason) => {
      'groupId': 'x-$id',
      'kind': kind,
      'from': from,
      'to': to,
      'startTime': start,
      'endTime': end,
      'reason': reason,
    };
    return {
      'hours': <String, dynamic>{},
      'timeOff': <Map<String, dynamic>>[
        if (unit != null && at == 1) off('BLOCK', today, today, '12:00', '13:00', 'Unit meeting'),
        if (unit != null && at == 2)
          off('LEAVE', _shiftDate(today, -2), _shiftDate(today, 5), null, null, 'Annual leave'),
      ],
    };
  });

  /// Visits still to come with a clinician.
  Iterable<Map<String, dynamic>> _expected(String id) => appointments.where(
    (a) =>
        a['clinicianProfileId'] == id &&
        const ['BOOKED', 'CONFIRMED', 'RESCHEDULED'].contains(a['state']) &&
        DateTime.parse(a['startAt'] as String).isAfter(DateTime.now()),
  );

  static String _wall(Object instant) => iso(DateTime.parse('$instant').toUtc().add(_offset)).substring(11, 16);

  static bool _isOutside(Map<String, dynamic> hours, Map<String, dynamic> visit) {
    final day = hours['${_weekday(clinicDate(visit['startAt'] as String))}'] as Map?;
    return day == null ||
        _wall(visit['startAt'] as Object).compareTo('${day['start']}') < 0 ||
        _wall(visit['endAt'] as Object).compareTo('${day['end']}') > 0;
  }

  List<Map<String, dynamic>> _visitsInside(String id, String from, String to, String? start, String? end) => [
    for (final v in _expected(id))
      if (from.compareTo(clinicDate(v['startAt'] as String)) <= 0 &&
          clinicDate(v['startAt'] as String).compareTo(to) <= 0 &&
          (start == null ||
              (_wall(v['startAt'] as Object).compareTo(end!) < 0 && _wall(v['endAt'] as Object).compareTo(start) > 0)))
        v,
  ];

  /// The counts of each day asked for: the demo's own visits where it has any,
  /// and for the other working days of the six months before and three months
  /// after, a figure made up from the date, so a month and a year have a shape
  /// (web: dayCounts in mockApi.ts). With no visit at all, every day is empty.
  List<Map<String, dynamic>> _dayCounts(String id, String from, String to, {required bool unit}) {
    final of = unit ? id : clinicians.where((c) => c['clinicianProfileId'] == id).firstOrNull?['clinicId'];
    final hours = clinics.where((c) => c['clinicId'] == of).firstOrNull?['openingHours'] as Map?;
    final staff = unit ? clinicians.where((c) => c['clinicId'] == id).length : 1;
    final today = clinicDate(DateTime.now());
    final all = [...appointments, ..._todayQueue];
    final days = <Map<String, dynamic>>[];
    for (var date = from; date.compareTo(to) <= 0; date = _shiftDate(date, 1)) {
      final weekday = DateTime.parse(date).weekday - 1;
      final open = hours?['$weekday'] as Map?;
      final openMinutes = open == null ? 0 : (_minutes('${open['end']}') - _minutes('${open['start']}')) * staff;
      final real = all.where(
        (a) => clinicDate(a['startAt'] as String) == date && (unit ? a['clinicId'] : a['clinicianProfileId']) == id,
      );
      final kept = real.where((a) => !'${a['state']}'.endsWith('CANCELLED'));
      var booked = kept.length, cancelled = real.length - booked;
      var minutes = kept.fold(
        0,
        (sum, a) => sum + DateTime.parse('${a['endAt']}').difference(DateTime.parse('${a['startAt']}')).inMinutes,
      );
      final ahead = DateTime.parse(date).difference(DateTime.parse(today)).inDays;
      if (real.isEmpty && appointments.isNotEmpty && openMinutes > 0 && ahead >= -180 && ahead <= 90) {
        final wave = '$id$date'.codeUnits.fold(7, (sum, letter) => (sum * 31 + letter) % 997) / 997;
        final thinning = ahead > 0 ? math.max(.1, 1 - ahead / 80) : 1;
        final busy = weekday == 0 ? .95 : .35 + weekday * .08;
        booked = (openMinutes * thinning * busy * (.4 + wave) / 30 * .8).round();
        minutes = booked * 30;
        cancelled = (booked * .06).round();
      }
      days.add({
        'date': date,
        'booked': booked,
        'cancelled': cancelled,
        'minutes': minutes,
        'openMinutes': openMinutes,
      });
    }
    return days;
  }

  Never _fail(int status, String code, String message, [Map<String, dynamic>? detail]) =>
      throw ApiError(status, sentence(message), code, detail);

  /// Answers one call. [patientSide] mirrors the web preview's check of its own
  /// path: a patient is not offered a session whose hours are over.
  Map<String, dynamic> answer(
    String method,
    String path,
    Object? body, {
    required bool patientSide,
    List<String> staffRoles = const [],
    String? staffId,
    String? clinicId,
  }) {
    final url = Uri.parse(path);
    final p = url.path;
    final q = url.queryParameters;
    final b = body is Map ? body.cast<String, dynamic>() : const <String, dynamic>{};
    RegExpMatch? match(String pattern) => RegExp(pattern).firstMatch(p);

    if (method == 'GET' && p == '/clinicians') return {'clinicians': clinicians, 'count': clinicians.length};
    if (method == 'GET' && p == '/clinics') return {'clinics': clinics, 'count': clinics.length};
    if (method == 'GET' && p == '/appointment-types') {
      final withForms = [
        for (final t in types)
          {
            ...t,
            'intakeForm': formOf(t['appointmentTypeId']),
            'feeAmountMinor': feeBands.where((f) => f['feeBandId'] == t['feeBandId']).firstOrNull?['baseAmountMinor'],
            'feeCurrency': 'XAF',
          },
      ];
      return {'gridUnitMinutes': _grid, 'appointmentTypes': withForms, 'count': types.length};
    }
    if (method == 'GET' && p == '/patients/me/appointments') {
      final mine = appointments.where((a) => a['patientProfileId'] == asked).toList();
      return {'when': 'all', 'count': mine.length, 'appointments': mine};
    }

    final day = match(r'^/clinics/([^/]+)/day$');
    if (method == 'GET' && day != null) {
      final unit = day.group(1);
      if (q['from'] != null) {
        final from = q['from']!, to = q['to'] ?? from;
        final found = [...appointments, ..._todayQueue].where((a) {
          final d = clinicDate(a['startAt'] as String);
          return a['clinicId'] == unit && d.compareTo(from) >= 0 && d.compareTo(to) <= 0;
        }).toList()..sort(_byStart);
        return {
          'clinicId': unit,
          'from': from,
          'to': to,
          'timezone': 'Africa/Douala',
          'count': found.length,
          'appointments': found,
          'patients': _named(found),
        };
      }
      final date = q['date'] ?? clinicDate(DateTime.now());
      final found =
          appointments.where((a) => a['clinicId'] == unit && clinicDate(a['startAt'] as String) == date).toList()
            ..sort(_byStart);
      return {
        'clinicId': unit,
        'date': date,
        'timezone': 'Africa/Douala',
        'count': found.length,
        'appointments': found,
        'patients': _named(found),
      };
    }

    final calendar = match(r'^/clinicians/([^/]+)/calendar$');
    if (method == 'GET' && calendar != null) {
      final id = calendar.group(1);
      final from = q['from'] ?? clinicDate(DateTime.now()), to = q['to'] ?? from;
      final found = [...appointments, ..._todayQueue].where((a) {
        final d = clinicDate(a['startAt'] as String);
        return a['clinicianProfileId'] == id && d.compareTo(from) >= 0 && d.compareTo(to) <= 0;
      }).toList()..sort(_byStart);
      return {
        'clinicianProfileId': id,
        'clinicId': clinicians.where((c) => c['clinicianProfileId'] == id).firstOrNull?['clinicId'],
        'from': from,
        'to': to,
        'timezone': 'Africa/Douala',
        'count': found.length,
        'appointments': found,
        'patients': _named(found),
      };
    }

    // How busy each day is, for the month and the year (services/directory/days.py).
    final counted = match(r'^/(clinics|clinicians)/([^/]+)/days$');
    if (method == 'GET' && counted != null) {
      return {
        'from': q['from'],
        'to': q['to'],
        'timezone': 'Africa/Douala',
        'days': _dayCounts(counted.group(2)!, q['from']!, q['to']!, unit: counted.group(1) == 'clinics'),
      };
    }

    // What a manager changed in a doctor's hours (ADR 0040), until they say they read it.
    final changes = match(r'^/clinicians/([^/]+)/changes(/seen)?$');
    if (changes != null) {
      if (method == 'POST') {
        hoursChanges.clear();
        return {'upTo': b['upTo']};
      }
      return {'changes': hoursChanges, 'upTo': hoursChanges.lastOrNull?['at']};
    }

    final slots = match(r'^/clinicians/([^/]+)/slots$');
    if (method == 'GET' && slots != null) {
      final id = slots.group(1)!, typeId = q['typeId'] ?? '';
      if (q['from'] != null) {
        final from = q['from']!, to = q['to'] ?? from;
        final days = <String, dynamic>{};
        for (var date = from; date.compareTo(to) <= 0; date = _shiftDate(date, 1)) {
          days[date] = freeStarts(id, date, typeId);
        }
        return {
          'clinicianProfileId': id,
          'from': from,
          'to': to,
          'appointmentTypeId': typeId,
          'gridUnitMinutes': _grid,
          'days': days,
        };
      }
      final date = q['date'] ?? '';
      return {
        'clinicianProfileId': id,
        'date': date,
        'appointmentTypeId': typeId,
        'gridUnitMinutes': _grid,
        'slots': freeStarts(id, date, typeId),
      };
    }

    // Care context (services/booking/care.py): the patient and the assigned
    // clinician read it; the desk, managers and administrators are refused;
    // only the patient changes it, while the visit is still ahead.
    final care = match(r'^/appointments/([^/]+)/care-context$');
    if (care != null) {
      final id = care.group(1)!;
      final found = [...appointments, ..._todayQueue].where((a) => a['appointmentId'] == id).firstOrNull;
      if (found == null) _fail(404, 'not_found', 'no such appointment');
      if (!patientSide && !staffRoles.contains('CLINICIAN')) {
        _fail(403, 'forbidden', 'that action is not permitted for this account');
      }
      final form = formOf(found['appointmentTypeId']);
      final open =
          const ['BOOKED', 'CONFIRMED', 'RESCHEDULED', 'DISRUPTED'].contains(found['state']) &&
          DateTime.parse(found['startAt'] as String).isAfter(DateTime.now());
      if (method == 'PUT') {
        if (!patientSide) _fail(403, 'forbidden', 'only the patient changes their answers');
        if (form == null) _fail(400, 'invalid_request', 'this visit asks no questions');
        if (b['consent'] != true) _fail(400, 'invalid_request', 'sharing answers needs your consent');
        final answers = (b['answers'] as Map? ?? const {}).cast<String, dynamic>();
        for (final f in _list(form['fields'])) {
          final given = answers[f['id']];
          if (f['required'] == true && (given == null || given == '')) {
            _fail(400, 'invalid_request', 'please answer: ${f['label']}');
          }
        }
        careContexts[id] = {
          'answers': answers,
          'submittedAt': DateTime.now().toUtc().toIso8601String(),
          'formVersion': form['version'],
        };
      }
      final held = careContexts[id];
      return {
        'appointmentId': id,
        'patientProfileId': found['patientProfileId'],
        'form': form,
        'answers': held?['answers'],
        'submittedAt': held?['submittedAt'],
        'editable': patientSide && open && form != null,
      };
    }

    // What the patient says of a visit they were seen at, once (FR-DIR-09).
    final told = match(r'^/appointments/([^/]+)/feedback$');
    if (told != null) {
      final id = told.group(1)!;
      if (method == 'POST') {
        if (feedback[id] != null) _fail(409, 'conflict', 'you have answered already');
        feedback[id] = {...b, 'submittedAt': iso(DateTime.now())};
      }
      return {'appointmentId': id, 'until': iso(DateTime.now().add(const Duration(days: 9))), 'given': feedback[id]};
    }

    // The visit's fee by mobile money: asked for, then approved on the phone.
    final fee = match(r'^/appointments/([^/]+)/payment$');
    if (fee != null) {
      final id = fee.group(1)!;
      final found = appointments.where((a) => a['appointmentId'] == id).firstOrNull;
      if (found == null) _fail(404, 'not_found', 'no such appointment');
      final type = types.where((t) => t['appointmentTypeId'] == found['appointmentTypeId']).firstOrNull;
      final band = feeBands.where((b) => b['feeBandId'] == type?['feeBandId']).firstOrNull;
      final held = payments[id];
      if (method == 'POST') {
        final digits = '${b['phone'] ?? ''}'.replaceAll(RegExp(r'\D'), '');
        if (!RegExp(r'^(237)?6\d{8}$').hasMatch(digits)) _fail(400, 'invalid_request', 'enter a mobile number');
        payments[id] = {'status': 'PENDING', 'paid': false, 'payerPhone': '${b['phone']}', 'asked': DateTime.now()};
      } else if (held?['status'] == 'PENDING' &&
          DateTime.now().difference(held!['asked'] as DateTime) > const Duration(seconds: 8)) {
        payments[id] = {'status': 'SUCCESSFUL', 'paid': true};
      }
      return {
        'appointmentId': id,
        'status': 'NONE',
        'paid': false,
        'amount': band?['baseAmountMinor'],
        'currency': 'XAF',
        ...{...?payments[id]}
          ..remove('attempt')
          // Who took the cash is for the desk alone.
          ..removeWhere((k, v) => patientSide && k == 'takenBy')
          ..updateAll((k, v) => v is DateTime ? iso(v) : v),
      };
    }

    // The desk took the fee in cash, or takes that back the same day (ADR 0036).
    final cash = match(r'^/appointments/([^/]+)/payment/cash(/undo)?$');
    if (cash != null && method == 'POST') {
      final id = cash.group(1)!;
      if (cash.group(2) != null) {
        if (payments[id]?['method'] != 'CASH' || payments[id]?['paid'] != true) {
          _fail(409, 'conflict', 'no cash payment to take back');
        }
        takings.undone(found: id, was: payments[id]!, reason: '${b['reason'] ?? ''}');
        payments[id] = {'status': 'REVERSED', 'paid': false, 'method': 'CASH'};
      } else {
        final held = payments[id];
        if (held?['paid'] == true && held?['attempt'] != b['attemptId']) _fail(409, 'conflict', 'already paid');
        if (held?['status'] == 'PENDING') _fail(409, 'conflict', 'a mobile payment is waiting');
        payments[id] = {
          'status': 'SUCCESSFUL',
          'paid': true,
          'method': 'CASH',
          'attempt': b['attemptId'],
          'takenAt': DateTime.now(),
          'takenBy': 'Nadine Fotso',
        };
      }
      return answer(
        'GET',
        '/appointments/$id/payment',
        null,
        patientSide: patientSide,
        staffRoles: staffRoles,
        staffId: staffId,
        clinicId: clinicId,
      );
    }

    // What was recorded by mistake, and a patient who left unseen (ADR 0033).
    final right = match(r'^/appointments/([^/]+)/(undo|left)$');
    if (right != null && method == 'POST') {
      final id = right.group(1)!;
      final found = [...appointments, ..._todayQueue].where((a) => a['appointmentId'] == id).firstOrNull;
      if (found == null) _fail(404, 'not_found', 'no such appointment');
      final was = found['state'];
      if (right.group(2) == 'left') {
        if (was != 'ARRIVED' && was != 'IN_CONSULTATION') {
          _fail(409, 'conflict', 'only a patient who is here can leave');
        }
        found['state'] = 'PATIENT_CANCELLED';
        found['outcome'] = 'LEFT_UNSEEN';
        _note(found, 'LEFT_UNSEEN', staffRoles);
      } else {
        if (was != 'ARRIVED' && was != 'NO_SHOW') _fail(409, 'conflict', 'only an arrival or a no-show can be undone');
        if ('${b['reason'] ?? ''}'.trim().isEmpty) _fail(400, 'invalid_request', 'say why');
        found['state'] = _before.remove(id) ?? 'BOOKED';
        _note(
          found,
          was == 'ARRIVED' ? 'ARRIVAL_UNDONE' : 'NO_SHOW_UNDONE',
          staffRoles,
          reason: b['reason'] as String?,
        );
      }
      found['version'] = (found['version'] as int? ?? 1) + 1;
      return found;
    }

    // A place in the queue as it stands now (FR-BKG-11).
    final place = match(r'^/appointments/([^/]+)/(ticket|invite-reply)$');
    if (place != null) {
      final id = place.group(1)!;
      final found = [...appointments, ..._todayQueue].where((a) => a['appointmentId'] == id).firstOrNull;
      final session = sessions.where((s) => s['sessionId'] == found?['sessionId']).firstOrNull;
      if (found == null || session == null) _fail(404, 'not_found', 'no such place');
      if (place.group(2) == 'invite-reply') {
        final yes = b['answer'] == 'YES';
        invites[id] = {
          ...?invites[id],
          'status': yes ? 'accepted' : 'declined',
          'answer': b['answer'],
          'eta': !yes ? null : invites[id]?['expiresAt'],
        };
        return {'invite': invites[id]};
      }
      final ahead = math.max(0, (found['position'] as int? ?? 1) - 1);
      return {
        'state': found['state'],
        'position': found['position'],
        'sessionStatus': session['status'],
        'issuedTickets': session['issuedTickets'],
        'arrivalWindowStart': found['arrivalWindowStart'],
        'arrivalWindowEnd': found['arrivalWindowEnd'],
        'ahead': ahead,
        'next': ahead == 0,
        'expectedStartAt': iso(DateTime.parse(found['startAt'] as String).add(const Duration(minutes: 10))),
        'lateGraceMinutes': 15,
        'invite': invites[id],
      };
    }

    final one = match(r'^/appointments/([^/]+)$');
    if (one != null) {
      final found = [...appointments, ..._todayQueue].where((a) => a['appointmentId'] == one.group(1)).firstOrNull;
      if (found == null) _fail(404, 'not_found', 'no such appointment');
      if (method == 'GET') {
        // The ledger entry once closed, and what cancelling now would record.
        final type = types.where((t) => t['appointmentTypeId'] == found['appointmentTypeId']).firstOrNull;
        final band = feeBands.where((b) => b['feeBandId'] == type?['feeBandId']).firstOrNull;
        const closed = ['COMPLETED', 'NO_SHOW', 'PATIENT_CANCELLED', 'CLINIC_CANCELLED'];
        final start = DateTime.parse(found['startAt'] as String);
        final late = start.difference(DateTime.now()).inMinutes / 60 < 24;
        final state = found['state'];
        return {
          ...found,
          // Staff read how to reach the patient, and whether a notice can go by email.
          if (!patientSide) ...{
            'patientPhone': found['patientPhone'] ?? '+237 677 01 02 03',
            'patientHasEmail': found['patientHasEmail'] ?? true,
          },
          // "By you" is the caller's own step, as the API compares it: a
          // patient's booking is not the receptionist's.
          'history': [
            for (final e in _historyOf(found))
              {...e, 'byYou': patientSide ? e['byYou'] : staffRoles.contains(e['actorRole'])},
          ],
          'reminders': _remindersOf(found),
          'ledger': closed.contains(state)
              ? {
                  'feeBandId': band?['feeBandId'],
                  'practice': band?['practice'],
                  'amountMinor': band?['baseAmountMinor'],
                  'currency': 'XAF',
                  'outcome': state == 'COMPLETED'
                      ? 'ATTENDED'
                      : state == 'NO_SHOW'
                      ? 'NO_SHOW'
                      : state == 'CLINIC_CANCELLED'
                      ? 'CLINIC_CANCELLED'
                      : 'CANCELLED_IN_WINDOW',
                  'entitlement': state == 'COMPLETED' || state == 'NO_SHOW' ? 'NONE' : 'FULL',
                  'settledAt': null,
                }
              : null,
          'cancellationPreview': const ['BOOKED', 'CONFIRMED', 'RESCHEDULED', 'DISRUPTED'].contains(state)
              ? {
                  'outcome': late ? 'CANCELLED_LATE' : 'CANCELLED_IN_WINDOW',
                  'entitlement': late ? 'PARTIAL' : 'FULL',
                  'amountMinor': band?['baseAmountMinor'],
                  'currency': 'XAF',
                  'freeUntil': iso(start.subtract(const Duration(hours: 24))),
                }
              : null,
        };
      }
      if (method == 'DELETE') {
        final late = DateTime.parse(found['startAt'] as String).difference(DateTime.now()) < _day;
        final byClinic = '${b['cancelledBy'] ?? ''}'.toUpperCase() == 'CLINIC';
        found['state'] = byClinic ? 'CLINIC_CANCELLED' : 'PATIENT_CANCELLED';
        _note(found, 'CANCELLED', staffRoles, reason: b['reason'] as String?);
        found['version'] = (found['version'] as int? ?? 1) + 1;
        if (found['sessionId'] != null) {
          final session = sessions.where((s) => s['sessionId'] == found['sessionId']).firstOrNull;
          if (session != null) session['issuedTickets'] = math.max(0, (session['issuedTickets'] as int) - 1);
        }
        return {
          ...found,
          'outcome': byClinic ? 'CLINIC_CANCELLED' : (late ? 'CANCELLED_LATE' : 'CANCELLED_IN_WINDOW'),
          'entitlement': byClinic || !late ? 'FULL' : 'PARTIAL',
          'note': 'The time is free again. The refund is a record; the hospital makes it itself.',
        };
      }
    }

    // A clinician's hours and time off, kept in memory.
    final avail = match(r'^/clinicians/([^/]+)/(availability|hours|time-off)(?:/([^/]+))?$');
    if (avail != null) {
      final id = avail.group(1)!;
      final held = _heldFor(id);
      final hours = held['hours'] as Map<String, dynamic>;
      final timeOff = held['timeOff'] as List<Map<String, dynamic>>;
      final unitHours = _unitHours(id);
      if (method == 'GET' && avail.group(2) == 'availability') {
        final inForce = hours.isEmpty ? unitHours : hours;
        final asked = q['from'];
        final inside = asked == null ? null : _visitsInside(id, asked, q['to'] ?? asked, q['startTime'], q['endTime']);
        return {
          'clinicianProfileId': id,
          'usesUnitHours': hours.isEmpty,
          'hours': hours,
          'unitHours': unitHours,
          'timeOff': timeOff,
          'managers': ['Rodrigue Owona'],
          'hoursChangedAt': held['changedAt'],
          'visitsOutside': [
            for (final v in _expected(id))
              if (_isOutside(inForce, v))
                {
                  for (final k in const ['appointmentId', 'reference', 'startAt', 'endAt']) k: v[k],
                },
          ],
          if (inside != null) ...{
            'visitsInside': inside.length,
            'patientsHere': appointments
                .where(
                  (a) =>
                      a['clinicianProfileId'] == id &&
                      a['state'] == 'ARRIVED' &&
                      asked == clinicDate(DateTime.now()) &&
                      clinicDate(a['startAt'] as String) == asked,
                )
                .length,
          },
        };
      }
      if (method == 'PUT' && avail.group(2) == 'hours') {
        final days = (b['days'] as Map? ?? const {}).cast<String, dynamic>();
        hours
          ..clear()
          ..addAll({
            for (final e in days.entries)
              if (e.value != null) e.key: e.value,
          });
        held['changedAt'] = iso(DateTime.now());
        return {'clinicianProfileId': id, 'usesUnitHours': hours.isEmpty, 'hours': hours};
      }
      if (method == 'POST' && avail.group(2) == 'time-off') {
        final from = '${b['from'] ?? b['date']}', to = '${b['to'] ?? b['date']}';
        final start = b['startTime'] as String?, end = b['endTime'] as String?;
        final already = timeOff.any(
          (t) => t['from'] == from && t['to'] == to && t['startTime'] == start && t['endTime'] == end,
        );
        if (already) _fail(409, 'conflict', 'that time is already off', {'rule': 'ALREADY_OFF'});
        final inside = _visitsInside(id, from, to, start, end);
        if (b['kind'] == 'BLOCK' && inside.isNotEmpty) _fail(409, 'conflict', 'visits are booked in that time');
        for (final v in inside) {
          v['state'] = 'DISRUPTED';
        }
        final item = {
          'groupId': 'x-${DateTime.now().microsecondsSinceEpoch}',
          'kind': b['kind'],
          'from': from,
          'to': to,
          'startTime': start,
          'endTime': end,
          'reason': b['reason'],
        };
        timeOff.add(item);
        return {
          ...item,
          'disrupted': [for (final v in inside) v['appointmentId']],
        };
      }
      if (method == 'DELETE' && avail.group(2) == 'time-off') {
        timeOff.removeWhere((t) => t['groupId'] == avail.group(3));
        return {'groupId': avail.group(3)};
      }
    }

    // What happens after booking, without the rules' fine print.
    final acted = match(r'^/appointments/([^/]+)/(reschedule|confirm|arrive|start|complete|no-show)$');
    if (method == 'POST' && acted != null) {
      final found = [...appointments, ..._todayQueue].where((a) => a['appointmentId'] == acted.group(1)).firstOrNull;
      if (found == null) _fail(404, 'not_found', 'no such appointment');
      const next = {
        'reschedule': 'RESCHEDULED',
        'confirm': 'CONFIRMED',
        'arrive': 'ARRIVED',
        'start': 'IN_CONSULTATION',
        'complete': 'COMPLETED',
        'no-show': 'NO_SHOW',
      };
      final before = found['startAt'];
      _before[acted.group(1)!] = '${found['state']}';
      if (acted.group(2) == 'reschedule') {
        final startAt = '${b['startAt'] ?? ''}';
        final length = DateTime.parse(found['endAt'] as String).difference(DateTime.parse(found['startAt'] as String));
        found['startAt'] = startAt;
        found['endAt'] = iso(DateTime.parse(startAt).add(length));
      }
      found['state'] = next[acted.group(2)];
      _note(
        found,
        const {'ARRIVED': 'ARRIVED', 'IN_CONSULTATION': 'CONSULTATION_STARTED'}[found['state']] ?? '${found['state']}',
        staffRoles,
        reason: b['reason'] as String?,
        before: found['state'] == 'RESCHEDULED' ? before : null,
      );
      found['version'] = (found['version'] as int? ?? 1) + 1;
      return found;
    }

    final unitSessions = match(r'^/clinics/([^/]+)/sessions$');
    // A unit manager publishes a session: its capacity is worked out from the pace.
    if (unitSessions != null && method == 'POST') {
      final start = '${b['startTime']}';
      final end = '${b['endTime']}';
      final rostered = (b['rosteredClinicianCount'] as num?)?.toInt() ?? 1;
      final hours = (_minutes(end) - _minutes(start)) / 60;
      final made = {
        'sessionId': 'se-${b['date']}-${start.replaceAll(':', '')}',
        'clinicId': unitSessions.group(1),
        'sessionDate': b['date'],
        'startTime': start,
        'endTime': end,
        'rosteredClinicianCount': rostered,
        'expectedThroughputPerHour': '4.5',
        'actualThroughputPerHour': null,
        'capacity': (hours * rostered * 4.5).floor(),
        'issuedTickets': 0,
        'status': 'OPEN',
      };
      sessions.add(made);
      return _sessionView(made);
    }
    if (unitSessions != null && method == 'GET') {
      final hospitalNow = iso(DateTime.now().toUtc().add(_offset)).substring(0, 16);
      bool open(Map<String, dynamic> s) =>
          !patientSide || '${s['sessionDate']}T${s['endTime']}'.compareTo(hospitalNow) > 0;
      return {
        'clinicId': unitSessions.group(1),
        'sessions': sessions.where((s) => s['clinicId'] == unitSessions.group(1) && open(s)).map(_sessionView).toList(),
      };
    }
    if (unitSessions != null && method == 'POST') {
      final start = b['startTime'] as String, end = b['endTime'] as String;
      final rostered = b['rosteredClinicianCount'] as int;
      final hours = (_minutes(end) - _minutes(start)) / 60;
      final created = {
        'sessionId': 'se-${b['date']}-${start.replaceAll(':', '')}-${_hex(4)}',
        'clinicId': unitSessions.group(1),
        'sessionDate': b['date'],
        'startTime': start,
        'endTime': end,
        'rosteredClinicianCount': rostered,
        'expectedThroughputPerHour': '4.5',
        'actualThroughputPerHour': null,
        'capacity': (hours * rostered * 4.5).floor(),
        'issuedTickets': 0,
        'status': 'OPEN',
      };
      sessions
        ..add(created)
        ..sort((a, b) => '${a['sessionDate']}${a['startTime']}'.compareTo('${b['sessionDate']}${b['startTime']}'));
      return _sessionView(created);
    }

    final unitPolicy = match(r'^/clinics/([^/]+)/queue-policy$');
    if (unitPolicy != null) {
      if (method == 'PATCH') _setPolicy('unit', b);
      return _policy(session: false);
    }

    // Only the receptionist marks a place urgent (ADR 0022).
    final urgent = match(r'^/appointments/([^/]+)/urgent$');
    if (urgent != null && method == 'POST') {
      if (!staffRoles.contains('RECEPTIONIST')) _fail(403, 'forbidden', 'only the front desk marks a place urgent');
      final found = [..._todayQueue, ...appointments].where((a) => a['appointmentId'] == urgent.group(1)).firstOrNull;
      if (found == null) _fail(404, 'not_found', 'no such appointment');
      if (b['urgent'] != false && '${b['reason'] ?? ''}'.trim().isEmpty) _fail(400, 'invalid_request', 'say why');
      found['urgent'] = b['urgent'] != false;
      return found;
    }

    final oneSession = match(r'^/sessions/([^/]+)(?:/(tickets|queue|next|close|invites|policy))?$');
    if (oneSession != null) {
      final session = sessions.where((s) => s['sessionId'] == oneSession.group(1)).firstOrNull;
      if (session == null) _fail(404, 'not_found', 'no such session');
      final tickets = [..._todayQueue, ...appointments].where((a) => a['sessionId'] == session['sessionId']).toList();
      final part = oneSession.group(2);
      if (method == 'GET' && part == null) return _sessionView(session);
      if (method == 'PATCH' && part == null) {
        final was = session['rosteredClinicianCount'] as int, now = DateTime.now();
        final count = session['rosteredClinicianCount'] = (b['rosteredClinicianCount'] as num?)?.toInt() ?? was;
        session['capacity'] = ((session['capacity'] as int) / was * count).floor();
        final moved = tickets.where((t) => _waits(t) && (_when(t, 'arrivalWindowStart')?.isAfter(now) ?? false));
        return {..._sessionView(session), 'moved': moved.length};
      }
      if (method == 'PATCH' && part == 'policy') {
        _setPolicy('session', b);
        return _policy();
      }
      if (method == 'GET' && part == 'queue') return _liveQueue(session, tickets);
      if (method == 'POST' && part == 'invites') {
        final asked = _invitable(tickets, session['rosteredClinicianCount'] as int);
        if (asked.isEmpty) _fail(409, 'conflict', 'nobody can be invited right now');
        final open = _policy()['inviteOpenMinutes'] as int, now = DateTime.now();
        for (final t in asked) {
          invites['${t['appointmentId']}'] = {
            'status': 'open',
            'sentAt': iso(now),
            'expiresAt': iso(now.add(Duration(minutes: open))),
            'answer': null,
            'eta': null,
          };
        }
        return {
          'invited': [for (final t in asked) t['appointmentId']],
          'openMinutes': open,
        };
      }
      if (method == 'POST' && part == 'tickets') {
        final desk = b['patientProfileId'] != null;
        if (b['channel'] == 'PHONE' && b['callbackPhone'] == null) {
          _fail(400, 'invalid_request', 'a booking by phone needs the number to call back');
        }
        session['issuedTickets'] = (session['issuedTickets'] as int) + 1;
        final n = session['issuedTickets'] as int;
        final window = _arrival(session, n);
        final made = {
          'appointmentId': 'a-t${_hex(6)}',
          'reference': 'APT-T${3000 + n}',
          'tenantId': 't-cm-001',
          'clinicId': session['clinicId'],
          'patientProfileId': b['patientProfileId'] ?? asked,
          'appointmentTypeId': 'at-gen-consult',
          'clinicianProfileId': null,
          'sessionId': session['sessionId'],
          'position': n,
          'startAt': iso(window),
          'endAt': iso(window.add(const Duration(minutes: 30))),
          'arrivalWindowStart': iso(window),
          'arrivalWindowEnd': iso(window.add(const Duration(minutes: 30))),
          // A walk-in is somebody at the desk now.
          'state': b['channel'] == 'WALK_IN' && session['sessionDate'] == clinicDate(DateTime.now())
              ? 'ARRIVED'
              : 'BOOKED',
          'callbackPhone': b['callbackPhone'],
          'channel': desk ? (b['channel'] ?? 'WALK_IN') : 'ONLINE',
          'bookedByRole': desk ? 'RECEPTIONIST' : null,
          'version': 1,
          'createdAt': iso(DateTime.now()),
        };
        appointments.add(made);
        return {...made, 'of': n};
      }
      if (method == 'POST' && part == 'next') {
        final override = b['overrideHold'] == true;
        if (override && '${b['reason'] ?? ''}'.trim().isEmpty) _fail(400, 'invalid_request', 'say why');
        final doctor = '${b['clinicianProfileId'] ?? 's-mbua'}';
        final busy = tickets.where((t) => t['state'] == 'IN_CONSULTATION' && t['clinicianProfileId'] == doctor);
        if (busy.isNotEmpty) {
          _fail(409, 'conflict', 'that doctor still has a patient with them', {
            'rule': 'DOCTOR_HAS_PATIENT',
            'reference': busy.first['reference'],
          });
        }
        final decided = _nextCall(tickets, DateTime.now().toUtc(), override: override);
        if (decided.hold != null) {
          _fail(409, 'conflict', 'the doctor is held for a booked patient who has not arrived yet', {
            'rule': 'HELD_FOR_BOOKED_PATIENT',
          });
        }
        final next = decided.call;
        if (next == null) _fail(409, 'conflict', 'nobody who has arrived is waiting');
        for (final t in decided.passes) {
          t['bypassCount'] = (t['bypassCount'] as int? ?? 0) + 1;
        }
        next['state'] = 'IN_CONSULTATION';
        next['clinicianProfileId'] = doctor;
        return next;
      }
      if (method == 'POST' && part == 'close') {
        session['status'] = 'CLOSED';
        session['actualThroughputPerHour'] = '3.8';
        final now = DateTime.now().toUtc();
        final waited = tickets.where((t) => _waits(t) && !_late(t, now)).toList();
        for (final t in waited) {
          t['state'] = 'CLINIC_CANCELLED';
        }
        return {..._sessionView(session), 'cancelled': waited.length};
      }
    }

    // The unit's message log, failures first. Fictional numbers only.
    final unitMessages = match(r'^/clinics/([^/]+)/messages$');
    if (method == 'GET' && unitMessages != null) {
      final day = q['day'] ?? clinicDate(DateTime.now());
      const kinds = [
        'APPOINTMENT_REMINDER',
        'BOOKING_CONFIRMATION',
        'APPOINTMENT_REMINDER',
        'BOOKING_RESCHEDULED',
        'BOOKING_CANCELLATION',
      ];
      final seed = int.parse(day.substring(day.length - 2));
      final at = unitMessages.group(1)!;
      final unit = appointments.where((a) => a['clinicId'] == at || _queues(at)).take(14).toList();
      // Today's went out between midnight and now; another day's, through its working hours.
      final opened = DateTime.parse('${day}T00:00:00+01:00');
      final minutes = day == clinicDate(DateTime.now()) ? DateTime.now().difference(opened).inMinutes : 18 * 60;
      final rows = [
        for (var i = 0; i < unit.length; i++)
          () {
            final a = unit[i];
            final channel = i % 3 == 1 ? 'EMAIL' : 'SMS';
            final failed = (i + seed) % 5 == 0;
            final bounced = channel == 'EMAIL' && (i + seed) % 7 == 3;
            final state = failed || bounced ? 'FAILED' : (i % 4 == 2 ? 'SENT' : 'DELIVERED');
            final name = patients['${a['patientProfileId']}'] ?? {'givenName': null, 'familyName': null};
            final phone = '+2376000001${i.toString().padLeft(2, '0')}';
            final named = [name['givenName'], name['familyName']].whereType<String>().join(' ');
            return <String, dynamic>{
              'messageLogId': 'ml-$day-$i',
              'appointmentId': a['appointmentId'],
              'kind': kinds[i % kinds.length],
              'channel': channel,
              'recipient': channel == 'SMS' ? phone : 'patient@atria.invalid',
              'deliveryState': state,
              'feedback': bounced ? 'BOUNCE' : null,
              'failureReason': failed || bounced
                  ? (channel == 'SMS'
                        ? 'Phone is currently unreachable/unavailable'
                        : 'Bounce: the mailbox does not exist')
                  : null,
              'settledAt': opened
                  .add(Duration(minutes: minutes * (unit.length - i * 5 % unit.length) ~/ (unit.length + 1)))
                  .toUtc()
                  .toIso8601String(),
              'reportedAt': null,
              'person': {'name': named.isEmpty ? null : named, 'phoneE164': phone},
              'visit': {'startAt': a['startAt'], 'state': a['state'], 'patientProfileId': a['patientProfileId']},
            };
          }(),
      ];
      rows.sort((x, y) {
        final failed = (y['deliveryState'] == 'FAILED' ? 1 : 0) - (x['deliveryState'] == 'FAILED' ? 1 : 0);
        return failed != 0 ? failed : '${y['settledAt']}'.compareTo('${x['settledAt']}');
      });
      final counts = <String, int>{};
      for (final r in rows) {
        counts.update(r['deliveryState'] as String, (n) => n + 1, ifAbsent: () => 1);
      }
      return {
        'clinicId': unitMessages.group(1),
        'clinicName': clinics.where((c) => c['clinicId'] == unitMessages.group(1)).firstOrNull?['name'],
        'day': day,
        'counts': counts,
        'messages': rows,
      };
    }

    final unitReport = match(r'^/clinics/([^/]+)/report$');
    if (method == 'GET' && unitReport != null) {
      return _report(unitReport.group(1)!, q);
    }

    if (method == 'GET' && p == '/patients') {
      final text = (q['q'] ?? '').trim();
      final sort = q['sort'] ?? 'date_desc';
      final digits = text.replaceAll(RegExp(r'[\s().-]'), '');
      bool matches(Map<String, dynamic> r) {
        if (RegExp(r'^\+?\d{4,}$').hasMatch(digits)) {
          return '${r['phoneE164']}'.contains(digits.replaceFirst('+', ''));
        }
        if (RegExp(r'^[a-z]{1,4}-?\d{2,}$', caseSensitive: false).hasMatch(text)) {
          return '${r['patientNumber']}'
              .replaceAll('-', '')
              .toLowerCase()
              .startsWith(text.replaceAll('-', '').toLowerCase());
        }
        final parts = _fold('${r['familyName']} ${r['givenName']}').split(' ');
        return _fold(text).split(' ').every((word) => parts.any((part) => part.startsWith(word)));
      }

      String key(Map<String, dynamic> r) =>
          sort.startsWith('name') ? _fold('${r['givenName']} ${r['familyName']}') : '${r['createdAt']}';
      final found = register.where((r) => text.isEmpty || matches(r)).toList()
        ..sort((a, b) => key(a).compareTo(key(b)) * (sort.endsWith('desc') ? -1 : 1));
      return {
        'q': text,
        'count': found.length,
        'more': text.isNotEmpty && found.length > 20,
        'nextCursor': null,
        'results': text.isEmpty ? found : found.take(20).toList(),
      };
    }
    if (method == 'POST' && p == '/patients') {
      final phone = b['phoneE164'] as String;
      final shared = register.where((r) => r['phoneE164'] == phone).toList();
      if (shared.isNotEmpty && b['sameNumberConfirmed'] != true) {
        _fail(409, 'conflict', 'a patient already has that number', {'rule': 'SAME_NUMBER', 'patients': shared});
      }
      String words(Map<String, dynamic> r) =>
          (_fold('${r['givenName']} ${r['familyName']}').split(' ')..sort()).join(' ');
      final alike = register
          .where((r) => b['dateOfBirth'] != null && r['dateOfBirth'] == b['dateOfBirth'] && words(r) == words(b))
          .toList();
      if (alike.isNotEmpty && b['samePersonConfirmed'] != true) {
        _fail(409, 'conflict', 'a patient with that name was born the same day', {
          'rule': 'SAME_PERSON',
          'patients': alike,
        });
      }
      if (b['checkOnly'] == true) return {'clear': true, 'underAge': _underAge(b)};
      _registerNext++;
      final entry = {
        'patientProfileId': 'pp-desk-$_registerNext',
        'givenName': b['givenName'],
        'familyName': b['familyName'],
        'phoneE164': phone,
        'patientNumber': 'DEM-${_registerNext.toString().padLeft(6, '0')}',
        'dateOfBirth': b['dateOfBirth'],
        'email': null,
        'preferredLanguage': 'en',
        'hasAccount': false,
        'phoneVerified': false,
        'emailVerified': false,
        'source': 'DESK',
        'createdAt': iso(DateTime.now()),
      };
      register.add(entry);
      if (b['privacyNotice'] case final Map said) {
        notices[entry['patientProfileId'] as String] = _noticeAt('${said['answer']}', '${said['language']}');
      }
      patients[entry['patientProfileId'] as String] = {
        'givenName': b['givenName'] as String?,
        'familyName': b['familyName'] as String?,
      };
      return entry;
    }
    final read = match(r'^/patients/([^/]+)/privacy-notice$');
    if (method == 'PUT' && read != null) {
      notices[read.group(1)!] = _noticeAt('${b['answer']}', '${b['language']}');
      return {'patientProfileId': read.group(1), 'privacyNotice': notices[read.group(1)!]};
    }
    // Whose care a patient is in (ADR 0039).
    final cared = match(r'^/patients/([^/]+)/(guardian|account)$');
    if (cared != null && cared.group(1) != 'me') {
      final id = cared.group(1)!;
      if (cared.group(2) == 'account') {
        register.where((r) => r['patientProfileId'] == id).firstOrNull?['hasAccount'] = true;
        return {'patientProfileId': id, 'hasAccount': true};
      }
      if (method == 'DELETE') {
        guardians.remove(id);
      } else {
        final adult = register.firstWhere((r) => r['patientProfileId'] == b['guardianPatientProfileId']);
        if (adult['hasAccount'] != true) _fail(409, 'conflict', 'no account', {'rule': 'GUARDIAN_NO_ACCOUNT'});
        if (_underAge(adult)) _fail(409, 'conflict', 'under age', {'rule': 'GUARDIAN_UNDER_AGE'});
        guardians[id] = {...adult, 'relation': b['relation']};
      }
      return {'guardian': guardians[id]};
    }
    final record = match(r'^/patients/([^/]+)$');
    if (method == 'GET' && record != null && record.group(1) != 'me') {
      final id = record.group(1)!;
      final found = register.where((r) => r['patientProfileId'] == id).firstOrNull;
      if (found == null) _fail(404, 'not_found', 'no such patient');
      // The visits in the caller's scope, as the API cuts them.
      final own = staffRoles.contains('CLINICIAN');
      final visits =
          appointments
              .where((a) => a['patientProfileId'] == id)
              .where((a) => own ? a['clinicianProfileId'] == staffId : (clinicId == null || a['clinicId'] == clinicId))
              .toList()
            ..sort((a, b) => '${b['startAt']}'.compareTo('${a['startAt']}'));
      return {
        ...found,
        'visitScope': own ? 'own' : 'clinic',
        'appointments': visits,
        'underAge': _underAge(found),
        'guardian': guardians[id],
        'children': [
          for (final MapEntry(key: child, value: adult) in guardians.entries)
            if (adult['patientProfileId'] == id)
              {
                ...register.firstWhere((r) => r['patientProfileId'] == child),
                'relation': adult['relation'],
                'ofAge': false,
              },
        ],
        'privacyNotice':
            notices[id] ??
            (guardians[id] != null
                ? {'answer': 'AGREED', 'how': 'GUARDIAN', 'at': iso(DateTime.now())}
                : found['hasAccount'] == true
                ? {'answer': 'AGREED', 'how': 'ONLINE', 'at': found['createdAt']}
                : null),
      };
    }

    final roster = match(r'^/clinics/([^/]+)/roster$');
    if (method == 'GET' && roster != null) {
      final date = q['date'] ?? clinicDate(DateTime.now());
      final unit = clinics.where((c) => c['clinicId'] == roster.group(1)).firstOrNull;
      final unitHours = (unit?['openingHours'] as Map?) ?? const {};
      final now = iso(DateTime.now().toUtc().add(_offset)).substring(11, 16);
      final today = date == clinicDate(DateTime.now());
      final mine = clinicians.where((c) => c['clinicId'] == roster.group(1)).toList();
      final rows = [
        for (var i = 0; i < mine.length; i++)
          () {
            final c = mine[i];
            final visits =
                appointments
                    .where(
                      (a) =>
                          a['clinicianProfileId'] == c['clinicianProfileId'] &&
                          clinicDate(a['startAt'] as String) == date &&
                          a['state'] != 'PATIENT_CANCELLED',
                    )
                    .length +
                (i * 3) % 7;
            final held = _heldFor('${c['clinicianProfileId']}');
            final own = held['hours'] as Map<String, dynamic>;
            final hours = (own.isEmpty ? unitHours : own)['${_weekday(date)}'] as Map?;
            final off = [
              for (final t in held['timeOff'] as List<Map<String, dynamic>>)
                if ('${t['from']}'.compareTo(date) <= 0 && date.compareTo('${t['to']}') <= 0) t,
            ];
            final leave = hours != null && off.any((t) => t['kind'] == 'LEAVE');
            final gone = hours != null && off.any((t) => t['startTime'] == null);
            final blocked =
                hours != null &&
                today &&
                off.any(
                  (t) =>
                      t['startTime'] != null &&
                      '${t['startTime']}'.compareTo(now) <= 0 &&
                      now.compareTo('${t['endTime']}') < 0,
                );
            final start = hours?['start'] as String?, end = hours?['end'] as String?;
            final status = hours == null
                ? 'OFF'
                : leave
                ? 'LEAVE'
                : gone
                ? 'UNAVAILABLE'
                : !today
                ? 'SCHEDULED'
                : now.compareTo(start!) < 0
                ? 'LATER'
                : blocked
                ? 'UNAVAILABLE'
                : now.compareTo(end!) < 0
                ? 'ON_SHIFT'
                : 'FINISHED';
            final working = hours == null ? 0 : (_minutes(end!) - _minutes(start!)) ~/ 60 * 60;
            return <String, dynamic>{
              'clinicianProfileId': c['clinicianProfileId'],
              'givenName': c['givenName'],
              'familyName': c['familyName'],
              'specialty': c['specialty'],
              'status': status,
              'startsAt': start,
              'endsAt': end,
              'timeOff': [
                if (hours != null)
                  for (final t in off)
                    {
                      for (final k in const ['kind', 'startTime', 'endTime']) k: t[k],
                    },
              ],
              'visits': gone || hours == null ? 0 : visits,
              'bookedMinutes': gone || hours == null ? 0 : visits * 30,
              'workingMinutes': gone ? 0 : working,
              'load': gone || working == 0 ? null : math.min(1, visits * 30 / working),
            };
          }(),
      ];
      return {
        'clinicId': roster.group(1),
        'date': date,
        'clinicians': rows,
        'onShift': rows.where((r) => r['status'] == 'ON_SHIFT').length,
      };
    }

    if (method == 'GET' && p == '/audit/changes') {
      final week = q['week'] ?? clinicDate(DateTime.now());
      final inWeek = _audit
          .where(
            (e) =>
                (e['action'] == 'appointment.cancel' || e['action'] == 'appointment.reschedule') &&
                clinicDate(DateTime.parse(e['occurredAt'] as String)).compareTo(week) >= 0 &&
                DateTime.parse(e['occurredAt'] as String)
                    .isBefore(DateTime.parse('${week}T00:00:00Z').add(const Duration(days: 7))),
          )
          .toList();
      final groups = <String, Map<String, dynamic>>{};
      for (final e in inWeek) {
        final g = groups.putIfAbsent(
          e['actorPersonId'] as String,
          () => {
            'actorPersonId': e['actorPersonId'],
            'actorName': e['actorName'],
            'actorRole': e['actorRole'],
            'cancellations': 0,
            'reschedules': 0,
            'flagged': 0,
            'changes': <Map<String, dynamic>>[],
          },
        );
        if (e['action'] == 'appointment.cancel') {
          g['cancellations'] = (g['cancellations'] as int) + 1;
        } else {
          g['reschedules'] = (g['reschedules'] as int) + 1;
        }
        if ((e['flags'] as List).isNotEmpty) g['flagged'] = (g['flagged'] as int) + 1;
        (g['changes'] as List).add({
          'auditEntryId': e['auditEntryId'],
          'occurredAt': e['occurredAt'],
          'action': e['action'],
          'appointmentId': 'a-4958',
          'reason': e['reason'],
          'flags': e['flags'],
        });
      }
      final actors = groups.values.toList()..sort((a, b) => (b['flagged'] as int) - (a['flagged'] as int));
      return {
        'week': week,
        'to': week,
        'actors': actors,
        'total': inWeek.length,
        'flagged': inWeek.where((e) => (e['flags'] as List).isNotEmpty).length,
      };
    }

    if (p == '/payments' || p.startsWith('/payments/')) {
      if (!staffRoles.any(const {'RECEPTIONIST', 'CLINIC_MANAGER', 'TENANT_ADMIN'}.contains)) {
        _fail(403, 'forbidden', 'not for you');
      }
      return takings.answer(method, p, q, b, clinicId) ?? _fail(404, 'not_found', 'no such payment');
    }

    if (p == '/feedback' || p.startsWith('/feedback/')) {
      final manages = staffRoles.contains('CLINIC_MANAGER');
      if (!manages && !staffRoles.contains('CLINICIAN')) _fail(403, 'forbidden', 'not for you');
      return said.answer(method, p, own: !manages, unit: clinicId) ?? _fail(404, 'not_found', 'no such answer');
    }

    if (method == 'GET' && p == '/audit/export') return auditExport(q);
    if (method == 'GET' && p == '/audit') {
      final (reachable, chosen) = _auditSelection(q);
      final limit = int.tryParse(q['limit'] ?? '') ?? 50;
      final offset = int.tryParse(q['cursor'] ?? '') ?? 0;
      final actors = <String, Map<String, dynamic>>{
        for (final e in reachable)
          e['actorPersonId'] as String: {
            'personId': e['actorPersonId'],
            'name': e['actorName'],
            'role': e['actorRole'],
          },
      }.values.toList()..sort((a, b) => '${a['name']}'.compareTo('${b['name']}'));
      return {
        'from': q['from'],
        'to': q['to'],
        'count': chosen.length,
        'nextCursor': offset + limit < chosen.length ? '${offset + limit}' : null,
        'entries': chosen.skip(offset).take(limit).toList(),
        'actors': actors,
        'actions': {for (final e in reachable) e['action'] as String}.toList()..sort(),
      };
    }

    if (method == 'POST' && p == '/appointments') return book(b);
    if (p == '/admin/settings' && method == 'GET') return _settingsOverview();

    _fail(404, 'not_found', 'the demo has no $method $p');
  }

  /// One thing that happens to a visit now, kept for its history.
  void _note(Map<String, dynamic> visit, String kind, List<String> staffRoles, {String? reason, Object? before}) =>
      _happened
          .putIfAbsent(visit['appointmentId'] as String, () => _begun(visit, beforeNow: true))
          .add(_event(kind, DateTime.now(), staffRoles.firstOrNull, visit['state'], reason: reason, before: before));

  Map<String, dynamic> _event(
    String kind,
    DateTime at,
    String? role,
    Object? state, {
    String? reason,
    Object? before,
  }) => {
    'appointmentEventId': 'ev-${_hex(8)}',
    'kind': kind,
    'toState': state,
    'actorRole': role ?? 'PATIENT',
    'byYou': role == null || role == 'PATIENT',
    'occurredAt': iso(at),
    'previousStartAt': before,
    'reason': reason,
  };

  /// What a visit of the demo's own went through before the demo opened.
  /// [beforeNow]: only that it was booked, as its state has just changed.
  List<Map<String, dynamic>> _begun(Map<String, dynamic> visit, {bool beforeNow = false}) {
    final start = DateTime.parse(visit['startAt'] as String);
    final state = visit['state'] as String;
    final desk = visit['bookedByRole'] as String?;
    final ago = DateTime.parse(visit['createdAt'] as String);
    final later = ago.add(const Duration(hours: 20));
    return [
      _event('BOOKED', ago, desk, 'BOOKED'),
      if (!beforeNow)
        ...switch (state) {
          'DISRUPTED' => [_event('DISRUPTED', later, 'CLINIC_MANAGER', state)],
          'CLINIC_CANCELLED' => [_event('CANCELLED', later, 'CLINIC_MANAGER', state)],
          'PATIENT_CANCELLED' => [_event('CANCELLED', later, null, state, reason: 'Schedule clash')],
          'COMPLETED' => [
            _event('ARRIVED', start.subtract(const Duration(minutes: 9)), 'RECEPTIONIST', 'ARRIVED'),
            _event('COMPLETED', start.add(const Duration(minutes: 28)), 'CLINICIAN', state),
          ],
          'NO_SHOW' => [_event('NO_SHOW', start.add(const Duration(hours: 1)), 'RECEPTIONIST', state)],
          _ => const <Map<String, dynamic>>[],
        },
    ];
  }

  List<Map<String, dynamic>> _historyOf(Map<String, dynamic> visit) =>
      _happened[visit['appointmentId']] ?? _begun(visit);

  /// The text reminder of a visit that was seen: sent the day before, and delivered.
  List<Map<String, dynamic>> _remindersOf(Map<String, dynamic> visit) {
    if (visit['state'] != 'COMPLETED' && visit['state'] != 'NO_SHOW') return const [];
    final sent = DateTime.parse(visit['startAt'] as String).subtract(const Duration(hours: 24));
    return [
      {'channel': 'SMS', 'deliveryState': 'DELIVERED', 'sentAt': iso(sent), 'settledAt': iso(sent)},
    ];
  }

  /// Every entry chosen, in words, for a file (GET /audit/export).
  Map<String, dynamic> auditExport(Map<String, String> asked) {
    final (_, chosen) = _auditSelection(asked);
    final today = ClinicClock.isoDate(DateTime.now());
    return {
      'from': asked['from'] ?? today,
      'to': asked['to'] ?? today,
      'columns': const [
        "When (hospital's clock)",
        'Who',
        'Role',
        'Action',
        'Action code',
        'Kind',
        'Record ID',
        'Unit ID',
        'Reason',
        'Before and after',
        'Connecting address',
      ],
      'rows': [
        for (final e in chosen)
          [
            '${ClinicClock.isoDate(DateTime.parse(e['occurredAt'] as String))} '
                '${ClinicClock.time(DateTime.parse(e['occurredAt'] as String))}',
            '${e['actorName'] ?? ''}',
            '${e['actorRole'] ?? ''}',
            capital(didWords('${e['action']}')),
            '${e['action']}',
            e['kind'] == 'READ' ? 'Read only' : 'Change',
            '${e['subjectId'] ?? ''}',
            '${e['clinicId'] ?? ''}',
            '${e['reason'] ?? ''}',
            '',
            '${(e['source'] as Map)['ip'] ?? ''}',
          ],
      ],
    };
  }

  /// When a numbered ticket's arrival window opens, as core/queue.py works it
  /// out: after those still waiting, counted from now once the session has
  /// begun, ten minutes early on a round five minutes.
  DateTime _arrival(Map<String, dynamic> session, int position) {
    final open = _sessionStart(session);
    final rate = 4.5 * (session['rosteredClinicianCount'] as int);
    final now = DateTime.now().toUtc();
    final begin = now.isAfter(open) ? now : open;
    final seen = now.isAfter(open) ? (now.difference(open).inMinutes / 60 * rate).floor() : 0;
    final ahead = math.max(0, position - 1 - seen);
    final turn = begin.add(Duration(minutes: (ahead * 60 / rate).round())).subtract(const Duration(minutes: 10));
    return DateTime.utc(turn.year, turn.month, turn.day, turn.hour, turn.minute - turn.minute % 5);
  }

  /// Whether the unit runs the general queue.
  bool _queues(String clinicId) => types.any(
    (t) => t['serviceLine'] == 'GENERAL' && (t['clinicIds'] == null || (t['clinicIds'] as List).contains(clinicId)),
  );

  /// A unit's figures for a period, as services/reporting counts them: a day,
  /// week, month or year, each of the size it would be, and none for a unit
  /// nobody has booked with.
  Map<String, dynamic> _report(String clinicId, Map<String, String> q) {
    final span = q['granularity'] ?? 'week';
    final from = q['week'] ?? q['date'] ?? clinicDate(DateTime.now());
    final index = clinics.indexWhere((c) => c['clinicId'] == clinicId);
    final used = appointments.any((a) => a['clinicId'] == clinicId || _queues(clinicId));
    final days = switch (span) {
      'day' => 1,
      'month' => 30,
      'year' => 365,
      _ => 7,
    };
    Map<String, dynamic> figures(String at) {
      final started = DateTime.parse(at).difference(DateTime.parse('2026-09-19')).inDays + days > 0;
      // A few more or fewer from one period to the next, the same each time it is read.
      final sway = DateTime.parse(at).millisecondsSinceEpoch ~/ Duration.millisecondsPerDay * 7 % 9;
      final week = 40 + (math.max(0, index) * 17) % 60 + sway;
      return _figures(used && started ? math.max(1, (week * math.min(days, 90) / 7).round()) : 0);
    }

    final now = figures(from);
    final before = q['before'] == null ? null : figures(q['before']!);
    int n(Map<String, dynamic> f, String key) => f[key] as int;
    double? rate(Map<String, dynamic> f) => f['attendance'] as double?;
    return {
      'clinicId': clinicId,
      'clinicName': index < 0 ? null : clinics[index]['name'],
      'from': from,
      'firstDay': '2026-09-19',
      ...now,
      'queue': _queues(clinicId) ? _measured(n(now, 'booked')) : null,
      if (before != null)
        'comparison': {
          'from': q['before'],
          'to': clinicDate(DateTime.parse('${from}T12:00:00Z').subtract(const Duration(days: 1))),
          'counts': {
            for (final key in ['booked', 'attended', 'noShow', 'cancelled', 'lateCancelled'])
              key: {'before': n(before, key), 'after': n(now, key), 'change': n(now, key) - n(before, key)},
          },
          'attendance': {
            'before': rate(before),
            'after': rate(now),
            'points': rate(before) == null || rate(now) == null
                ? null
                : ((rate(now)! - rate(before)!) * 1000).round() / 10,
          },
        },
    };
  }

  /// What the general queue measured, from the places taken in it.
  Map<String, dynamic> _measured(int places) => {
    'tickets': places,
    'seen': (places * .82).round(),
    'byChannel': {'ONLINE': (places * .6).round(), 'WALK_IN': places - (places * .6).round()},
    'medianWaitMinutes': places == 0 ? null : 24,
    'medianConsultationMinutes': places == 0 ? null : 13,
    'arrivedInWindow': (places * .7).round(),
    'promiseBreached': (places * .1).round(),
    'medianBreachMinutes': places == 0 ? null : 9,
    'longestBreachMinutes': places == 0 ? null : 75,
    'bypassed': (places * .08).round(),
    'urgent': (places * .05).round(),
    'late': (places * .12).round(),
    'doctorIdleWhileWaitingMinutes': places == 0 ? 0 : 18,
  };

  /// The visits of a period by what became of them. Every group adds up to the whole.
  Map<String, dynamic> _figures(int booked) {
    int r(num v) => v.round();
    double? rate(int came, int missed) => came + missed == 0 ? null : (came / (came + missed) * 1000).round() / 1000;
    final attended = r(booked * .71), noShow = r(booked * .09), cancelled = r(booked * .08), late = r(booked * .04);

    /// Shares of the booked, of those who came and of those who did not; the first takes what rounding leaves.
    List<Map<String, dynamic>> split(String key, Map<String, (double, double, double)> shares) {
      final rows = [
        for (final MapEntry(key: name, value: (b, a, m)) in shares.entries)
          [name, r(booked * b), r(attended * a), r(noShow * m)],
      ];
      for (final (i, whole) in [(1, booked), (2, attended), (3, noShow)]) {
        final rest = rows.skip(1).fold(0, (n, row) => n + (row[i] as int));
        rows.first[i] = whole - rest;
      }
      return [
        for (final [name, b as int, a as int, m as int] in rows)
          if (b > 0) {key: name, 'booked': b, 'attended': a, 'noShow': m, 'attendance': rate(a, m)},
      ];
    }

    final entries = attended + noShow + cancelled + late;
    return {
      'booked': booked,
      'attended': attended,
      'noShow': noShow,
      'cancelled': cancelled,
      'lateCancelled': late,
      'attendance': rate(attended, noShow),
      'byChannel': split('channel', {
        'ONLINE': (.55, .56, .6),
        'WALK_IN': (.25, .27, 0),
        'PHONE': (.15, .13, .3),
        'REFERRAL': (.05, .04, .1),
      }),
      'byBookedBy': split('bookedBy', {
        'PATIENT': (.55, .56, .6),
        'RECEPTIONIST': (.38, .38, .3),
        'CLINICIAN': (.07, .06, .1),
      }),
      'byReminder': split('reminder', {'SENT': (.7, .76, .4), 'FAILED': (.05, .04, .2), 'NOT_SENT': (.25, .2, .4)}),
      'ledger': {
        'entries': entries,
        'currency': 'XAF',
        'byEntitlement': [
          if (entries > 0) ...[
            {'entitlement': 'FULL', 'entries': cancelled, 'amountMinor': cancelled * 5000},
            {'entitlement': 'PARTIAL', 'entries': late, 'amountMinor': late * 2500},
            {'entitlement': 'NONE', 'entries': attended + noShow, 'amountMinor': 0},
          ],
        ],
        'byBand': [
          if (entries > 0) ...[
            {'practice': 'Specialist, first visit', 'entries': r(entries * .6), 'amountMinor': r(entries * .6) * 5000},
            {
              'practice': 'Specialist, follow-up',
              'entries': entries - r(entries * .6),
              'amountMinor': (entries - r(entries * .6)) * 3000,
            },
          ],
        ],
      },
    };
  }

  // The audit log: a spread of the last ten days, by the demo's own staff.
  List<Map<String, dynamic>> _auditEntries() {
    const actors = [
      ('p-desk', 'Nadine Fotso', 'RECEPTIONIST', 'u-rhb-medicine'),
      ('p-nkoulou', 'Jean-Paul Nkoulou', 'CLINICIAN', 'u-rhb-medicine'),
      ('p-manager', 'Rodrigue Owona', 'CLINIC_MANAGER', 'u-rhb-medicine'),
      ('p-admin', 'Sandrine Eyenga', 'TENANT_ADMIN', null),
    ];
    const kinds = [
      ('schedule.day', 'READ', 'CLINIC', 9, null),
      ('appointment.read', 'READ', 'APPOINTMENT', 1, null),
      ('appointment.arrive', 'WRITE', 'APPOINTMENT', 1, null),
      ('appointment.reschedule', 'WRITE', 'APPOINTMENT', 1, 'Patient asked for the afternoon'),
      ('appointment.cancel', 'WRITE', 'APPOINTMENT', 1, 'Clinician called away'),
      ('schedule.calendar', 'READ', 'CLINICIAN', 6, null),
      ('availability.time_off', 'WRITE', 'CLINICIAN', 0, 'Conference in Douala'),
      ('staff.update_roles', 'WRITE', 'STAFF', 0, null),
    ];
    final now = DateTime.now().toUtc();
    return [
      for (var i = 0; i < 64; i++)
        () {
          final actor = actors[i % 3 == 2 && i % 9 == 8 ? 3 : i % 3];
          final kind = kinds[(i * 5) % kinds.length];
          return <String, dynamic>{
            'auditEntryId': 'au-$i',
            'occurredAt': iso(now.subtract(Duration(minutes: (i * 3.6 * 60).round() + 7))),
            'actorPersonId': actor.$1,
            'actorName': actor.$2,
            'actorRole': actor.$3,
            'action': kind.$1,
            'kind': kind.$2,
            'subjectType': kind.$3,
            'subjectId': '${kind.$3.toLowerCase()}-$i',
            'clinicId': actor.$4 ?? 'u-rhb-opd',
            'patientCount': kind.$4,
            'reason': kind.$5,
            'flags': i == 4 ? ['POTENTIAL_SELF_BENEFIT'] : <String>[],
            'source': {'ip': '196.202.${10 + (i % 4)}.${20 + (i % 7)}'},
          };
        }(),
    ];
  }

  (List<Map<String, dynamic>>, List<Map<String, dynamic>>) _auditSelection(Map<String, String> q) {
    final from = q['from'] ?? '0000';
    final to = '${q['to'] ?? '9999'}T23:59:59Z';
    final actor = q['actor'], action = q['action'], kind = q['kind'];
    final reachable = _audit.where((e) {
      final at = e['occurredAt'] as String;
      return at.compareTo(from) >= 0 && at.compareTo(to) <= 0;
    }).toList();
    final chosen = reachable
        .where(
          (e) =>
              (actor == null || e['actorPersonId'] == actor) &&
              (action == null || e['action'] == action) &&
              (kind == null || e['kind'] == kind),
        )
        .toList();
    return (reachable, chosen);
  }

  /// What deleting the account does to the visits (services/booking/
  /// appointments.py cancel_ahead): every visit still ahead is called off, and
  /// a queue place until its window closes. Returns how many.
  int cancelAhead(String patientProfileId) {
    final now = DateTime.now().toUtc();
    var done = 0;
    for (final v in appointments.where((a) => a['patientProfileId'] == patientProfileId)) {
      if (!const ['BOOKED', 'CONFIRMED', 'RESCHEDULED', 'DISRUPTED'].contains(v['state'])) continue;
      final ticket = v['sessionId'] != null;
      final ends = DateTime.parse(v['endAt'] as String), starts = DateTime.parse(v['startAt'] as String);
      if ((ticket && ends.isBefore(now)) || (!ticket && !starts.isAfter(now))) continue;
      v['state'] = 'PATIENT_CANCELLED';
      done++;
    }
    return done;
  }

  /// A booking, as POST /appointments makes it: refused when the time is not
  /// free, and once, for a nine o'clock start, as if just taken, so the
  /// conflict screen can be seen.
  Map<String, dynamic> book(Map<String, dynamic> b) {
    final startAt = b['startAt'] as String;
    final date = clinicDate(startAt);
    final free = freeStarts(
      b['clinicianProfileId'] as String,
      date,
      b['appointmentTypeId'] as String,
    ).any((s) => s['startAt'] == startAt);
    if (!free || (startAt.endsWith('09:00:00Z') && !_conflictShown)) {
      _conflictShown = true;
      _fail(409, 'conflict', 'that time has just been taken');
    }
    final patient = b['patientProfileId'] as String?;
    final made = _appointment(
      b['clinicianProfileId'] as String,
      b['appointmentTypeId'] as String,
      DateTime.parse(startAt),
      'BOOKED',
      0,
      patient: patient ?? asked,
      bookedByRole: patient == null ? null : 'RECEPTIONIST',
      channel: patient == null ? null : b['channel'] as String?,
    );
    appointments.add(made);
    final intake = (b['intake'] as Map?)?.cast<String, dynamic>();
    if (intake?['consent'] == true) {
      careContexts[made['appointmentId'] as String] = {
        'answers': (intake!['answers'] as Map? ?? const {}).cast<String, dynamic>(),
        'submittedAt': DateTime.now().toUtc().toIso8601String(),
        'formVersion': 1,
      };
      return {...made, 'careContext': 'SAVED'};
    }
    return made;
  }

  /// Pretty JSON, for debugging a demo answer.
  static String show(Object value) => const JsonEncoder.withIndent('  ').convert(value);
}
