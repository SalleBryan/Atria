import 'package:flutter/material.dart' show TextField;
import 'package:flutter_test/flutter_test.dart';

import 'book.dart';
import 'support.dart';

void main() => journeys(() {
  testWidgets('a patient books a specialist, and the desk and the doctor see it (NFR-MNT-05)', (tester) async {
    final patient = await Someone.signIn(tester, 'patient');
    await patient.open('/find-care');
    final chosen = await chooseTime(patient);
    await patient.press(find.text('Book'));
    await patient.write(find.byType(TextField), 'Short of breath on the stairs');
    await patient.press(find.textContaining('Share my answers'));
    await patient.press(find.text('Share and book'));
    final reference = await booked(patient);
    await patient.says('${chosen.day}, ${chosen.time}');

    // It is held: nobody else is offered that time.
    final other = await Someone.signIn(tester, 'patient');
    await other.open('/find-care');
    expect((await chooseTime(other)).day, chosen.day);
    expect(find.text(chosen.time), findsNothing);

    // The unit's desk finds it on its day, and is not shown what the patient told the doctor.
    final desk = await Someone.signIn(tester, 'n.fotso');
    await desk.open();
    await visitAt(desk, chosen, patient.name, reference);
    await desk.says('Confirmed');
    await desk.says('read only by them and their clinician');
    expect(find.textContaining('Short of breath'), findsNothing);

    final doctor = await Someone.signIn(tester, 'j.nkoulou');
    await doctor.open();
    await visitAt(doctor, chosen, patient.name, reference);
    await doctor.press(find.text('Show'));
    await doctor.says('Short of breath on the stairs');

    nothingWrong([patient, other, desk, doctor]);
  }, timeout: const Timeout(Duration(minutes: 3)));
});
