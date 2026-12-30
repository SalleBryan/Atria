import 'package:flutter_test/flutter_test.dart';

import 'book.dart';
import 'support.dart';

void main() => journeys(() {
  testWidgets('a patient cancels a visit, and its time is free for somebody else (NFR-MNT-05)', (tester) async {
    final patient = await Someone.signIn(tester, 'patient');
    await patient.open('/find-care');
    final chosen = await chooseTime(patient);
    await patient.press(find.text('Book'));
    await patient.press(find.text('Book without answers'));
    final reference = await booked(patient);
    await patient.press(find.text('View my visit'));

    await patient.press(find.text('Cancel'));
    await patient.says('Cancel this visit?');
    await patient.says('You are in time');
    await patient.press(find.text('Schedule clash'));
    await patient.press(find.text('Cancel visit'));
    await patient.says('Visit $reference cancelled');
    await patient.open('/visits');
    await patient.press(find.text('Past'));
    await patient.says('Cancelled');

    // The first free time is that one again.
    final other = await Someone.signIn(tester, 'patient');
    await other.open('/find-care');
    expect(await chooseTime(other), chosen);

    final desk = await Someone.signIn(tester, 'n.fotso');
    await desk.open();
    await visitAt(desk, chosen, patient.name, reference);
    await desk.says('Cancelled by patient');

    nothingWrong([patient, other, desk]);
  }, timeout: const Timeout(Duration(minutes: 3)));
});
