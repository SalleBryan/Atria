import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../l10n/words.dart';
import '../config.dart';
import '../patient/data.dart';
import '../theme/look.dart';
import '../theme/tokens.dart';
import '../ui/care.dart';
import '../ui/care_page.dart';
import '../ui/layout.dart';
import 'visit.dart' show openDirections;

/// The hospital's units on a map of the site: each placed unit a pin.
/// Choosing one, from its pin or the list, shows where it is inside, the way
/// to its door and its hours.
class HospitalUnits extends StatefulWidget {
  const HospitalUnits({super.key, required this.clinics});
  final List<Clinic> clinics;

  @override
  State<HospitalUnits> createState() => _HospitalUnitsState();
}

class _HospitalUnitsState extends State<HospitalUnits> {
  String? chosen;
  int page = 0;
  final _top = GlobalKey();

  void choose(String id) {
    setState(() => chosen = id);
    final at = _top.currentContext;
    if (at != null) unawaited(Scrollable.ensureVisible(at, duration: const Duration(milliseconds: 350)));
  }

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final clinics = widget.clinics;
    if (clinics.isEmpty) {
      return CareEmpty(
        icon: 'pin',
        title: tr('No units are listed yet'),
        line: tr('Each unit will be here with its hours and the way to its door.'),
      );
    }
    final pick = clinics.where((c) => c.id == chosen).firstOrNull ?? clinics.first;
    final pages = Pages(clinics, phonePage, page);
    return Column(
      key: _top,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _SiteMap(clinics: clinics, chosen: pick.id, onChoose: choose),
        const SizedBox(height: 14),
        AnimatedSwitcher(
          duration: AtriaMotion.effectsDefaultDuration,
          child: _Unit(key: ValueKey(pick.id), clinic: pick),
        ),
        if (clinics.length > 1) ...[
          const SizedBox(height: 22),
          CarePart(tr('All units')),
          const SizedBox(height: 10),
          for (final clinic in pages.shown) ...[
            CareRow(
              icon: 'building',
              title: clinic.name,
              detail: [clinic.whereInside, _today(clinic)].where((s) => s.isNotEmpty).join(' · '),
              on: clinic.id == pick.id ? look.nextInk : null,
              onTap: () => choose(clinic.id),
            ),
            const SizedBox(height: 10),
          ],
          if (pages.pages > 1)
            Pager.of(
              pages,
              onPrevious: () => setState(() => page = pages.page - 1),
              onNext: () => setState(() => page = pages.page + 1),
            ),
        ],
      ],
    );
  }
}

List<String> get _days => [
  tr('Monday'),
  tr('Tuesday'),
  tr('Wednesday'),
  tr('Thursday'),
  tr('Friday'),
  tr('Saturday'),
  tr('Sunday'),
];

/// "08:00 to 16:00", or null on a day the unit is closed.
String? _hours(Clinic clinic, int day) => switch (clinic.openingHours?['$day']) {
  {'start': final String a, 'end': final String b} => tr('{0} to {1}', [a, b]),
  _ => null,
};

int get _weekday => DateTime.parse(ClinicClock.isoDate(DateTime.now())).weekday - 1;

String _today(Clinic clinic) => switch (_hours(clinic, _weekday)) {
  final String hours => tr('open {0}', [hours]),
  null => tr('closed today'),
};

class _Unit extends StatelessWidget {
  const _Unit({super.key, required this.clinic});
  final Clinic clinic;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final where = [clinic.whereInside, clinic.address].nonNulls.where((s) => s.isNotEmpty).join(' · ');
    return CareCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Semantics(header: true, child: Text(clinic.name, style: Words.heading(look.title))),
          if (where.isNotEmpty) ...[const SizedBox(height: 4), Text(where, style: Words.detail(look.detail))],
          if (clinic.walkingDirections case final String way) ...[
            const SizedBox(height: 12),
            CareSaid('pin', way, ink: look.title, mark: look.nextInk),
          ],
          const SizedBox(height: 16),
          for (var day = 0; day < 7; day++)
            MergeSemantics(
              child: Padding(
                padding: const EdgeInsets.symmetric(vertical: 6),
                child: Row(
                  children: [
                    Expanded(
                      child: Text(
                        _days[day],
                        style: Words.body(
                          day == _weekday ? look.title : look.detail,
                          weight: day == _weekday ? 700 : 500,
                        ),
                      ),
                    ),
                    Text(
                      _hours(clinic, day) ?? tr('Closed'),
                      style: Words.body(
                        _hours(clinic, day) == null ? look.detail : look.title,
                        weight: day == _weekday ? 700 : 600,
                      ),
                    ),
                  ],
                ),
              ),
            ),
          const SizedBox(height: 14),
          CarePill(tr('Directions to the hospital'), icon: 'pin', onTap: () => unawaited(openDirections(clinic))),
        ],
      ),
    );
  }
}

/// The placed entrances drawn relative to one another, with a route from the
/// gate to the chosen one. A drawing, not a live map: nothing is sent anywhere.
class _SiteMap extends StatelessWidget {
  const _SiteMap({required this.clinics, required this.chosen, required this.onChoose});
  final List<Clinic> clinics;
  final String? chosen;
  final ValueChanged<String> onChoose;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final placed = [
      for (final c in clinics)
        if (c.entrance != null) (clinic: c, door: c.entrance!),
    ];
    if (placed.isEmpty) {
      return CareCard(
        child: CareSaid(
          'pin',
          tr(
            '{0} has not placed its units on the map yet. Directions lead to the hospital, and the '
            'front desk can show you the way.',
            [AtriaConfig.hospital],
          ),
          ink: look.title,
          mark: look.nextInk,
        ),
      );
    }
    return CareCard(
      padding: const EdgeInsets.all(8),
      child: AspectRatio(
        aspectRatio: 400 / 230,
        child: LayoutBuilder(
          builder: (context, box) {
            final lats = placed.map((p) => p.door.lat);
            final lngs = placed.map((p) => p.door.lng);
            final minLat = lats.reduce(math.min), maxLat = lats.reduce(math.max);
            final minLng = lngs.reduce(math.min), maxLng = lngs.reduce(math.max);
            const pad = 34.0;
            final span = math.max(math.max(maxLat - minLat, maxLng - minLng), .0004);
            final scale = math.min(box.maxWidth - 2 * pad, box.maxHeight - 2 * pad - 16) / span;
            final ox = (box.maxWidth - (maxLng - minLng) * scale) / 2;
            final oy = (box.maxHeight - 16 - (maxLat - minLat) * scale) / 2;
            Offset at(({double lat, double lng}) d) =>
                Offset(ox + (d.lng - minLng) * scale, box.maxHeight - 16 - (oy + (d.lat - minLat) * scale));
            final gate = Offset(box.maxWidth / 2, box.maxHeight - 16);
            final pick = placed.where((p) => p.clinic.id == chosen).firstOrNull;
            final label = Words.small(look.title, weight: 700);
            return Stack(
              children: [
                Positioned.fill(
                  child: TweenAnimationBuilder<double>(
                    key: ValueKey(chosen),
                    tween: Tween(begin: 0, end: 1),
                    duration: const Duration(milliseconds: 900),
                    curve: AtriaMotion.effects,
                    builder: (context, t, _) => CustomPaint(
                      painter: _SitePainter(
                        gate: gate,
                        to: pick == null ? null : at(pick.door),
                        drawn: t,
                        ground: look.ground,
                        road: look.card,
                        route: look.next,
                      ),
                    ),
                  ),
                ),
                for (final p in placed)
                  Positioned(
                    left: at(p.door).dx - 24,
                    top: at(p.door).dy - 24,
                    child: Semantics(
                      button: true,
                      selected: p.clinic.id == chosen,
                      label: p.clinic.name,
                      child: GestureDetector(
                        behavior: HitTestBehavior.opaque,
                        onTap: () => onChoose(p.clinic.id),
                        child: SizedBox(
                          width: 48,
                          height: 48,
                          child: Center(
                            child: AnimatedContainer(
                              duration: AtriaMotion.spatialFastDuration,
                              curve: AtriaMotion.spatialFast,
                              width: p.clinic.id == chosen ? 24 : 16,
                              height: p.clinic.id == chosen ? 24 : 16,
                              decoration: BoxDecoration(
                                shape: BoxShape.circle,
                                color: p.clinic.id == chosen ? look.next : look.card,
                                border: Border.all(color: p.clinic.id == chosen ? look.card : look.nextInk, width: 3),
                              ),
                            ),
                          ),
                        ),
                      ),
                    ),
                  ),
                if (pick != null)
                  Positioned.fromRect(
                    rect: _labelSpot(pick.clinic.name, label, MediaQuery.textScalerOf(context), at(pick.door), gate, [
                      for (final p in placed)
                        if (p.clinic.id != chosen) at(p.door),
                    ], Size(box.maxWidth, box.maxHeight - 28)),
                    child: IgnorePointer(
                      child: Container(
                        alignment: Alignment.center,
                        padding: const EdgeInsets.symmetric(horizontal: 10),
                        decoration: BoxDecoration(
                          color: look.card,
                          borderRadius: BorderRadius.circular(14),
                          boxShadow: look.lift,
                        ),
                        child: Text(
                          pick.clinic.name,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          textAlign: TextAlign.center,
                          style: label,
                        ),
                      ),
                    ),
                  ),
                Positioned(
                  left: gate.dx - 26,
                  top: gate.dy - 11,
                  child: MediaQuery.withNoTextScaling(
                    child: Container(
                      width: 52,
                      height: 22,
                      alignment: Alignment.center,
                      decoration: BoxDecoration(color: look.navy, borderRadius: BorderRadius.circular(11)),
                      child: Text(tr('Gate'), style: Words.small(look.card, weight: 700)),
                    ),
                  ),
                ),
              ],
            );
          },
        ),
      ),
    );
  }
}

/// Where the chosen unit's name sits: of the spots around its pin, the one
/// that hides no other pin and as little of the route from the gate as it can,
/// inside the map.
Rect _labelSpot(
  String name,
  TextStyle style,
  TextScaler scaler,
  Offset pin,
  Offset gate,
  List<Offset> others,
  Size map,
) {
  final text = TextPainter(
    text: TextSpan(text: name, style: style),
    maxLines: 1,
    textScaler: scaler,
    textDirection: TextDirection.ltr,
  )..layout();
  final w = math.min(text.width + 24, map.width - 16), h = text.height + 12;
  const gap = 17.0;
  Rect clampIn(Rect r) => Rect.fromLTWH(r.left.clamp(8.0, map.width - w - 8), r.top.clamp(6.0, map.height - h), w, h);
  final tries = [
    Rect.fromLTWH(pin.dx - w / 2, pin.dy - gap - h, w, h),
    Rect.fromLTWH(pin.dx + gap / 2, pin.dy - gap - h, w, h),
    Rect.fromLTWH(pin.dx - w - gap / 2, pin.dy - gap - h, w, h),
    Rect.fromLTWH(pin.dx - w / 2, pin.dy + gap, w, h),
    Rect.fromLTWH(pin.dx + gap / 2, pin.dy + gap, w, h),
    Rect.fromLTWH(pin.dx - w - gap / 2, pin.dy + gap, w, h),
    Rect.fromLTWH(pin.dx + gap, pin.dy - h / 2, w, h),
    Rect.fromLTWH(pin.dx - gap - w, pin.dy - h / 2, w, h),
  ].map(clampIn).toList();
  // The route runs up from the gate, then across to the pin.
  final route = [
    for (var t = 0.0; t <= 1; t += .05) Offset(gate.dx, gate.dy + (pin.dy - gate.dy) * t),
    for (var t = 0.0; t <= 1; t += .05) Offset(gate.dx + (pin.dx - gate.dx) * t, pin.dy),
  ];
  double cost(Rect r) =>
      (r.inflate(4).contains(pin) ? 1000.0 : 0.0) +
      100 * others.where((o) => r.inflate(14).contains(o)).length +
      route.where((o) => r.inflate(3).contains(o)).length;
  return tries.reduce((best, r) => cost(r) < cost(best) ? r : best);
}

class _SitePainter extends CustomPainter {
  _SitePainter({
    required this.gate,
    required this.to,
    required this.drawn,
    required this.ground,
    required this.road,
    required this.route,
  });
  final Offset gate;
  final Offset? to;
  final double drawn;
  final Color ground;
  final Color road;
  final Color route;

  @override
  void paint(Canvas canvas, Size size) {
    canvas.drawRRect(RRect.fromRectAndRadius(Offset.zero & size, const Radius.circular(24)), Paint()..color = ground);
    canvas.drawLine(
      Offset(16, gate.dy),
      Offset(size.width - 16, gate.dy),
      Paint()
        ..color = road
        ..strokeWidth = 7
        ..strokeCap = StrokeCap.round,
    );
    if (to == null) return;
    final path = Path()
      ..moveTo(gate.dx, gate.dy)
      ..lineTo(gate.dx, to!.dy)
      ..lineTo(to!.dx, to!.dy);
    for (final metric in path.computeMetrics()) {
      canvas.drawPath(
        metric.extractPath(0, metric.length * drawn),
        Paint()
          ..color = route
          ..style = PaintingStyle.stroke
          ..strokeWidth = 3
          ..strokeCap = StrokeCap.round
          ..strokeJoin = StrokeJoin.round,
      );
    }
  }

  @override
  bool shouldRepaint(_SitePainter old) => old.drawn != drawn || old.to != to || old.ground != ground;
}
