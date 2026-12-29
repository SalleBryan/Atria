import 'package:atria/demo/demo.dart';
import 'package:flutter_test/flutter_test.dart';

import 'support/screens.dart';

/// Home, full and empty, at every size a phone, a fold or a tablet has. A
/// part that does not fit fails the test by itself: Flutter reports it.
void main() {
  setUpAll(loadFonts);

  void nothingBooked(DemoApi api) =>
      api.hospital.appointments.removeWhere((a) => a['patientProfileId'] == 'pp-preview');
  void nothingLost(DemoApi api) => api.hospital.appointments.removeWhere((a) => a['state'] == 'DISRUPTED');

  for (final MapEntry(key: name, value: size) in sizes.entries) {
    testWidgets('Home on $name', (tester) async {
      final app = Shown(tester, size);
      await app.open('/home');
      expect(find.text('Choose a new time'), findsOneWidget);
      expect(find.text('Next visit'), findsOneWidget);
      expect(find.textContaining('Good '), findsNothing, reason: 'no greeting on any screen');
      await app.shoot('home-$name');
    });

    testWidgets('Home for someone new on $name', (tester) async {
      final app = Shown(tester, size);
      await app.open('/home', before: nothingBooked);
      expect(find.text('Find a time that suits you.'), findsOneWidget);
      expect(find.text('Book again'), findsNothing);
      await app.shoot('home-new-$name');
    });
  }

  testWidgets('the next visit is the strong card when nothing needs a new time', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await app.open('/home', before: nothingLost);
    expect(find.text('Choose a new time'), findsNothing);
    expect(find.text('NEXT VISIT · CONFIRMED'), findsOneWidget);
    await app.shoot('home-strong');
  });

  testWidgets('Home holds with the largest text a phone offers', (tester) async {
    final app = Shown(tester, sizes['phone-small']!, words: 2);
    await app.open('/home');
    expect(find.text('Choose a new time'), findsOneWidget);
    await app.shoot('home-large-words');
  });

  testWidgets('a Home that could not be read says so, and tries again', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await app.open('/home', before: (_) => app.line.down = true);
    expect(find.text('Your visits could not be read'), findsOneWidget);
    await app.shoot('home-failed');
    app.line.down = false;
    await tester.tap(find.text('Try again'));
    await app.settle();
    expect(find.text('Next visit'), findsOneWidget);
  });
}
