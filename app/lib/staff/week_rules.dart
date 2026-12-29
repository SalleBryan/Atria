import '../patient/data.dart';
import 'data.dart';
import 'day_rules.dart';

/// The rules behind the week, kept apart so they are tested without a screen
/// (web: weekRules.ts): which days it has, and how full a clinician's is.

/// Minutes since midnight in "07:30".
int toMinutes(String hhmm) {
  final parts = hhmm.split(':');
  return int.parse(parts[0]) * 60 + int.parse(parts[1]);
}

String dateOf(Appointment visit) => ClinicClock.isoDate(visit.startAt);

/// Monday to Saturday, and Sunday when a unit opens on it, someone is booked
/// on it or it was asked for.
List<String> daysOf(String monday, Iterable<Appointment> visits, List<Clinic> units, String asked) {
  final sunday = ClinicClock.shiftDate(monday, 6);
  final open =
      asked == sunday || units.any((u) => u.openingHours?['6'] != null) || visits.any((v) => dateOf(v) == sunday);
  return [for (var i = 0; i < (open ? 7 : 6); i++) ClinicClock.shiftDate(monday, i)];
}

/// One clinician's week: visits not cancelled, the minutes they take, and
/// those minutes against the unit's opening hours (null where it has none).
typedef WeekLoad = ({Clinician clinician, Clinic? unit, int visits, int minutes, double? share});

/// How full each clinician's week is, the fullest first. A clinician who has
/// left the directory is measured against the unit their visits are in.
List<WeekLoad> loadsOf(List<Clinician> clinicians, Iterable<Appointment> visits, List<Clinic> units, String monday) =>
    [
      for (final clinician in clinicians)
        () {
          final theirs = visits
              .where((v) => v.clinicianId == clinician.id && !cancelledStates.contains(v.state))
              .toList();
          final unitId = clinician.clinicId ?? theirs.firstOrNull?.clinicId;
          final unit = units.where((u) => u.id == unitId).firstOrNull;
          var open = 0;
          for (var i = 0; i < 7; i++) {
            final hours = unit?.hoursOn(ClinicClock.onDate(ClinicClock.shiftDate(monday, i)));
            if (hours != null) open += toMinutes(hours.end) - toMinutes(hours.start);
          }
          final minutes = theirs.fold(0, (sum, v) => sum + minutesOf(v));
          return (
            clinician: clinician,
            unit: unit,
            visits: theirs.length,
            minutes: minutes,
            share: open == 0 ? null : minutes / open,
          );
        }(),
    ]..sort((a, b) {
      if (a.minutes != b.minutes) return b.minutes - a.minutes;
      return a.clinician.name.compareTo(b.clinician.name);
    });

/// "2.5 h", "14 h".
String hoursText(int minutes) {
  final hours = minutes / 60;
  final said = hours == hours.roundToDouble() || hours >= 10 ? '${hours.round()}' : hours.toStringAsFixed(1);
  return '$said h';
}
