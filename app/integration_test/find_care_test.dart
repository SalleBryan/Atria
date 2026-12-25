import 'package:flutter_test/flutter_test.dart';

import 'tour.dart';

/// Find care's filters, and a specialty opened from a link.
void main() {
  Tour.init();

  testWidgets('find care filters', (tester) async {
    final tour = await Tour.boot(tester);
    await tour.go('/find-care');
    await tour.shot('find-care-1-find-care');

    await tour.tap('', finder: find.bySemanticsLabel(RegExp('^Filter')));
    await tour.shot('find-care-2-filters');
    // The option in the menu, which is drawn over the page (last in the tree).
    await tour.tap('', finder: find.text('Paediatrics').last);
    await tour.shot('find-care-3-filtered');
    await tour.back();

    await tour.go('/find-care?specialty=Cardiology');
    expect(tour.shows('Cardiology'), isTrue);
    await tour.shot('find-care-4-linked-specialty');
  });
}
