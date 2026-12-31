import 'package:atria/ui/expressive.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';

import 'support.dart';

/// A time with a doctor, as the pages say it: "Sun 3 Jan" and "08:00".
typedef Chosen = ({String day, String time});

/// The first time still free with a cardiologist, some days ahead: far enough
/// to cancel in time, and never a public holiday.
Future<Chosen> chooseTime(Someone patient) async {
  await patient.press(find.textContaining('Dr Jean-Paul Nkoulou'));
  await patient.press(find.textContaining(RegExp(r'^\d+ free$')), number: 2);
  await patient.press(find.textContaining(RegExp(r'^\d\d:\d\d$')));
  final (day, time) = patient.read(RegExp(r'^(\w{3} \d+ \w{3}), (\d\d:\d\d)$'));
  return (day: day, time: time);
}

/// The reference on the page that says it is booked.
Future<String> booked(Someone patient) async {
  await patient.says('You are booked');
  return patient.read(RegExp(r'^(Reference) (APT-[0-9A-F]+)$')).$2;
}

/// Finds a visit as staff do: its day, the patient, the visit's own page.
Future<void> visitAt(Someone staff, Chosen chosen, String patient, String reference) async {
  Finder day(String named) =>
      find.byWidgetPredicate((w) => w is Pressable && RegExp(named).hasMatch(w.semanticLabel ?? ''));
  final itsDay = day('day ${chosen.day.split(' ')[1]} ');
  final today = await staff.see(day(', today\$'));
  // One week is listed at a time, and the visit may be in the next.
  if (itsDay.evaluate().isEmpty) await staff.swipeOn(find.ancestor(of: today, matching: find.byType(PageView)));
  await staff.press(itsDay);
  await staff.says(chosen.day);
  await staff.press(find.textContaining(patient));
  await staff.says(reference);
}
