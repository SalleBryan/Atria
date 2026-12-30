import 'package:flutter_test/flutter_test.dart';

import 'support.dart';

void main() => journeys(() {
  testWidgets('a patient takes a place in the queue, arrives, is called and is seen (NFR-MNT-05)', (tester) async {
    final patient = await Someone.signIn(tester, 'patient');
    await patient.open('/queue');
    await patient.press(find.textContaining(RegExp(r'^\d+ places left$')));
    await patient.press(find.text('Take a place'));
    await patient.says('Your place in the queue');

    // The desk opens on the session running now, and finds them in it.
    final desk = await Someone.signIn(tester, 'k.ngassa');
    await desk.open('/console/queue');
    await desk.says(patient.name);
    await desk.press(find.text('Arrived'));
    await desk.says('Here now');

    // A general practitioner's day is the queue, and who comes next is the server's decision.
    final doctor = await Someone.signIn(tester, 'w.mbua');
    await doctor.open();
    await doctor.says(patient.name);
    await doctor.press(find.text('Call my next patient'));
    await doctor.says('With you now');
    await doctor.says(patient.name);

    await patient.open('/visits');
    await patient.says('In consultation');

    await doctor.open();
    await doctor.press(find.text('Done'));
    await doctor.says('Everyone has been called');

    await patient.open('/visits');
    await patient.press(find.text('Past'));
    await patient.says('Attended');

    nothingWrong([patient, desk, doctor]);
  }, timeout: const Timeout(Duration(minutes: 3)));
});
