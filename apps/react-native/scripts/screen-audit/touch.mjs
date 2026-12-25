// Touch-target check for the screen audit (`--touch`): after each shot, lists every tappable on screen with its
// frame and hitSlop, and checks the touch rule:
// a hit area of at least 44 × 44 pt, at least 8 pt between the hit areas of different actions, none overlapping.
//
// Measured in the running app, not inferred from code: the fiber tree gives every element with a press or input
// handler, `measureInWindow` its frame, and Fabric's `findNodeAtPoint` whether it is really on top at its centre
// (a sheet over a page hides the page's buttons). Native menus and gestures without a JS handler are not seen.
import fs from 'node:fs';
import path from 'node:path';

export const MIN_HIT = 44;
export const MIN_GAP = 8;

/** Runs inside the app as an __audit job (`A` = globalThis.__audit). Returns the raw tappables. */
export const touchJob = `
  const HANDLERS = ['onPress', 'onLongPress', 'onPressIn', 'onChangeText', 'onValueChange', 'onSlidingComplete'];
  const UI = globalThis.nativeFabricUIManager;
  const nameOf = (f) => {
    const t = f && f.elementType;
    if (!t) return null;
    if (typeof t === 'string') return t;
    return t.displayName || t.name || (t.render && (t.render.displayName || t.render.name)) || (t.type && (t.type.displayName || t.type.name)) || null;
  };
  const firstHost = (f) => {
    const queue = [f];
    while (queue.length) {
      const n = queue.shift();
      if (n.tag === 5 && n.stateNode) return n;
      for (let c = n.child; c; c = c.sibling) queue.push(c);
    }
    return null;
  };
  const textOf = (f) => {
    let out = '';
    const stack = [f];
    while (stack.length && out.length < 48) {
      const n = stack.pop();
      if (n.tag === 6 && typeof n.memoizedProps === 'string') out += (out ? ' ' : '') + n.memoizedProps;
      const kids = [];
      for (let c = n.child; c; c = c.sibling) kids.push(c);
      for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]);
    }
    return out.replace(/\\s+/g, ' ').trim().slice(0, 48);
  };
  // Inactive stack screens stay mounted: skip anything under a screen that isn't the active one.
  const onActiveScreen = (f) => {
    for (let a = f.return; a; a = a.return) {
      const p = a.memoizedProps;
      if (p && typeof p === 'object' && p.activityState !== undefined && p.activityState !== 2 && /Screen/.test(nameOf(a) || '')) return false;
    }
    return true;
  };
  const SKIP = /^(View|Text|Animated|Pressable|TouchableOpacity|TouchableHighlight|TouchableWithoutFeedback|TextInput|Context|Provider|Consumer|Fragment|Memo|ForwardRef|Unknown|with|AnimatedComponent|CssInterop|Styled|NativeWind|Interop)/;
  const ownersOf = (f) => {
    const out = [];
    for (let a = f; a && out.length < 6; a = a.return) {
      const n = nameOf(a);
      if (n && typeof a.elementType !== 'string' && !SKIP.test(n) && !out.includes(n)) out.push(n);
    }
    return out;
  };
  const byHost = new Map();
  for (const f of A.fibers()) {
    const p = f.memoizedProps;
    if (!p || typeof p !== 'object') continue;
    const kind = HANDLERS.find((k) => typeof p[k] === 'function');
    if (!kind) continue;
    const host = firstHost(f);
    if (!host || !onActiveScreen(host)) continue;
    let e = byHost.get(host.stateNode);
    if (!e) byHost.set(host.stateNode, (e = { host, kinds: [], hitSlop: null, label: null, disabled: false, outer: f }));
    if (!e.kinds.includes(kind)) e.kinds.push(kind);
    if (p.hitSlop != null && e.hitSlop == null) e.hitSlop = p.hitSlop;
    if (p.disabled === true || (p.accessibilityState && p.accessibilityState.disabled === true)) e.disabled = true;
    const label = p.accessibilityLabel || p['aria-label'] || p.placeholder || p.testID;
    if (label && !e.label) e.label = String(label).slice(0, 48);
    e.outer = f; // fibers come root-first per branch; the last one seen is the innermost handler, the first the outermost
    if (!e.first) e.first = f;
  }
  const publicOf = (h) => (h.stateNode && h.stateNode.canonical ? h.stateNode.canonical.publicInstance : h.stateNode);
  const measure = (h) => new Promise((resolve) => {
    const pi = publicOf(h);
    if (!pi || typeof pi.measureInWindow !== 'function') return resolve(null);
    const timer = setTimeout(() => resolve(null), 800);
    try { pi.measureInWindow((x, y, w, hh) => { clearTimeout(timer); resolve({ x, y, w, h: hh }); }); } catch { clearTimeout(timer); resolve(null); }
  });
  let rootHost = [...__REACT_DEVTOOLS_GLOBAL_HOOK__.getFiberRoots(1)][0].current;
  while (rootHost && !(rootHost.tag === 5 && rootHost.stateNode)) rootHost = rootHost.child;
  const rootNode = rootHost && rootHost.stateNode && rootHost.stateNode.node;
  const topAt = (x, y) => new Promise((resolve) => {
    if (!UI || !UI.findNodeAtPoint || !rootNode) return resolve(undefined);
    const timer = setTimeout(() => resolve(undefined), 800);
    try { UI.findNodeAtPoint(rootNode, x, y, (handle) => { clearTimeout(timer); resolve(handle || null); }); } catch { clearTimeout(timer); resolve(undefined); }
  });
  const isOwn = (hit, host) => {
    for (let a = hit; a; a = a.return) if (a.stateNode === host.stateNode) return true; // the host or inside it
    return false;
  };
  const measured = [];
  for (const e of byHost.values()) {
    const r = await measure(e.host);
    if (!r || !(r.w > 0 && r.h > 0)) continue;
    if (r.x + r.w <= 0 || r.y + r.h <= 0 || r.x >= 402 || r.y >= 874) continue;
    measured.push({ e, r });
  }
  const hosts = new Set(measured.map((m) => m.e.host.stateNode));
  // What a finger at (x, y) would meet, for this item: itself, another tappable on top of it, nothing that takes the
  // touch here (the hit lands on an ancestor: pointerEvents none, collapsed), or a surface covering it.
  const scrollerOf = (f) => {
    for (let a = f.return; a; a = a.return) if (a.tag === 5 && /ScrollView$/.test(nameOf(a) || '')) return a.stateNode;
    return null;
  };
  const classify = (hit, host) => {
    if (hit === undefined) return 'own'; // no hit-testing available: trust the frame
    if (!hit) return 'cover';
    if (isOwn(hit, host)) return 'own';
    for (let a = hit; a; a = a.return)
      if (hosts.has(a.stateNode))
        // A tappable outside the item's scroll view (a sticky footer's button over a row scrolled under it) is fixed
        // chrome the row passes beneath, not a neighbour drawn into it.
        return scrollerOf(host) && scrollerOf(host) !== scrollerOf(a) ? 'cover' : 'tappable';
    for (let a = host; a; a = a.return) if (a.stateNode === hit.stateNode) return 'ancestor';
    return 'cover';
  };
  const FRACTIONS = [0.15, 0.5, 0.85];
  const out = [];
  for (const { e, r } of measured) {
    const at = async (fx, fy) =>
      classify(await topAt(Math.min(Math.max(r.x + r.w * fx, 1), 401), Math.min(Math.max(r.y + r.h * fy, 1), 873)), e.host);
    const centre = await at(0.5, 0.5);
    // Not a target right now unless a finger at its centre reaches it: anything on top (a sheet, the page over a
    // covered route, the keyboard bar) or nothing hit-testable there (a closed section, pointerEvents none) drops it.
    if (centre !== 'own') continue;
    // Partly under a surface (scrolled under a floating bar or a sticky footer): where it is now isn't its layout.
    let clipped = false;
    for (const fy of FRACTIONS) for (const fx of FRACTIONS) if (!clipped && (await at(fx, fy)) === 'cover') clipped = true;
    out.push({
      rect: [r.x, r.y, r.w, r.h].map((v) => Math.round(v * 10) / 10),
      hitSlop: e.hitSlop,
      kinds: e.kinds,
      disabled: e.disabled,
      clipped,
      label: e.label || textOf(e.first) || null,
      owners: ownersOf(e.first),
    });
  }
  return out;
`;

const slopOf = (s) => {
  if (s == null) return { top: 0, left: 0, bottom: 0, right: 0 };
  if (typeof s === 'number') return { top: s, left: s, bottom: s, right: s };
  return { top: s.top || 0, left: s.left || 0, bottom: s.bottom || 0, right: s.right || 0 };
};
const contains = (a, b) =>
  a[0] <= b[0] + 0.5 && a[1] <= b[1] + 0.5 && a[0] + a[2] >= b[0] + b[2] - 0.5 && a[1] + a[3] >= b[1] + b[3] - 0.5;
const separation = (a, b) => {
  const dx = Math.max(b[0] - (a[0] + a[2]), a[0] - (b[0] + b[2]));
  const dy = Math.max(b[1] - (a[1] + a[3]), a[1] - (b[1] + b[3]));
  // Side by side or stacked: the gap along the axis they're apart on. Diagonal: the larger gap. Both < 0: overlap.
  return dx < 0 && dy < 0 ? Math.max(dx, dy) : Math.max(dx, dy);
};

/** The design-system and self-ui components, read from their exports: tappables they draw get the rule from #35. */
export function primitiveNames(root) {
  const names = new Set();
  for (const dir of ['src/components/ui/design-system', 'src/components/self-ui']) {
    const abs = path.join(root, dir);
    if (!fs.existsSync(abs)) continue;
    for (const f of fs.readdirSync(abs, { recursive: true })) {
      if (!/\.tsx?$/.test(f)) continue;
      const src = fs.readFileSync(path.join(abs, f), 'utf8');
      for (const m of src.matchAll(/export (?:const|function) ([A-Z][A-Za-z0-9]+)/g)) names.add(m[1]);
    }
  }
  return names;
}

/** Adds hit areas and findings to the raw list: size under 44, gap under 8 or overlap, nested inside another. */
export function analyseTouch(items, primitives = new Set()) {
  // One control often has two handlers on two nested hosts of the same frame (a card and its press surface): one entry.
  const same = (a, b) => a.rect.every((v, k) => Math.abs(v - b.rect[k]) < 0.6);
  const unique = [];
  for (const it of items) {
    const twin = unique.find((u) => same(u, it));
    if (!twin) unique.push({ ...it, owners: [...it.owners] });
    else {
      if (!twin.label || /^[a-z0-9-]+$/.test(twin.label)) twin.label = it.label || twin.label;
      if (twin.hitSlop == null) twin.hitSlop = it.hitSlop;
      twin.disabled = twin.disabled && it.disabled;
      twin.clipped = twin.clipped || it.clipped;
      for (const n of it.owners) if (!twin.owners.includes(n)) twin.owners.push(n);
      for (const k of it.kinds) if (!twin.kinds.includes(k)) twin.kinds.push(k);
    }
  }
  const list = unique.map((it, i) => {
    const s = slopOf(it.hitSlop);
    const [x, y, w, h] = it.rect;
    const hit = [x - s.left, y - s.top, w + s.left + s.right, h + s.top + s.bottom].map((v) => Math.round(v * 10) / 10);
    const primitive = it.owners.find((n) => primitives.has(n)) || null;
    return { i, ...it, hit, primitive, owner: it.owners.find((n) => !primitives.has(n)) || it.owners[0] || null };
  });
  // Drawn inside another tappable: the innermost one that contains it.
  for (const a of list) {
    a.nestedIn = null;
    for (const b of list)
      if (a !== b && contains(b.rect, a.rect) && !contains(a.rect, b.rect))
        if (a.nestedIn == null || contains(list[a.nestedIn].rect, b.rect)) a.nestedIn = b.i;
    // A part of its container's control, not an action of its own: a text input or an unlabelled slot inside a
    // pressable (a search field's input and icon). The container is what gets checked.
    a.part = a.nestedIn != null && (a.kinds.every((k) => k === 'onChangeText') || !a.label);
    // A dimmed backdrop that closes a menu or sheet covers the screen; nothing is "next to" it.
    a.backdrop = a.rect[2] * a.rect[3] > 0.8 * 402 * 874;
    // A toast passes over the page for a few seconds: neither it nor what it covers then is a layout problem.
    a.transient = a.owners.some((n) => /Toast/.test(n));
  }
  // Rows of one list (same column, stacked) and options of one segmented control (same row) may touch: each is
  // one block of at least 44, and their edges are drawn. Anything else needs the gap.
  const rowmates = (a, b) => {
    if (Math.abs(separation(a.hit, b.hit)) > 2) return false;
    const column =
      Math.abs(a.hit[0] - b.hit[0]) < 1 &&
      Math.abs(a.hit[2] - b.hit[2]) < 1 &&
      a.hit[3] >= MIN_HIT &&
      b.hit[3] >= MIN_HIT;
    // One segmented control (Segments, NativeIconSegments): its options are drawn as one frame.
    const control = (x) => x.owners.find((n) => /Segments/.test(n));
    const segments =
      !!control(a) &&
      control(a) === control(b) &&
      Math.abs(a.hit[1] - b.hit[1]) < 1 &&
      Math.abs(a.hit[3] - b.hit[3]) < 1;
    return column || segments;
  };
  for (const a of list) {
    a.small = Math.min(a.hit[2], a.hit[3]) < MIN_HIT && !a.disabled && !a.part && !a.clipped;
    let nearest = null;
    for (const b of list) {
      if (a === b || a.part || b.part || a.clipped || b.clipped || a.backdrop || b.backdrop || rowmates(a, b)) continue;
      if (a.transient || b.transient) continue;
      if (contains(b.rect, a.rect) || contains(a.rect, b.rect)) continue;
      const g = separation(a.hit, b.hit);
      if (!nearest || g < nearest.gap) nearest = { gap: Math.round(g * 10) / 10, to: b.label || b.owner || '?' };
    }
    a.nearest = nearest;
    a.tight = !!nearest && nearest.gap < MIN_GAP && !a.disabled && !a.part && !a.clipped;
  }
  return list;
}

const fmt = (r) => `${r[2]}×${r[3]}`;
const kindOf = (it) =>
  it.kinds.every((k) => k === 'onChangeText')
    ? 'input'
    : it.kinds.some((k) => k === 'onValueChange' || k === 'onSlidingComplete')
      ? 'control'
      : it.backdrop
        ? 'backdrop'
        : 'button';

/** touch.json (everything) and touch.md (findings per shot) in the audit's output folder; --only runs merge. */
export function writeTouchReport(out, entries, { only } = {}) {
  const file = path.join(out, 'touch.json');
  const prev = only && fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : [];
  const keep = prev.filter((p) => !entries.some((e) => e.id === p.id && e.theme === p.theme));
  const all = [...keep, ...entries];
  fs.writeFileSync(file, JSON.stringify(all, null, 1));
  const lines = [
    '# Touch targets',
    '',
    `Rule: hit area ≥ ${MIN_HIT}×${MIN_HIT} pt, ≥ ${MIN_GAP} pt between the hit areas of different actions. Measured in the app (frame + hitSlop). Not counted: rows of one list touching each other, options of one segmented control, a screen-wide backdrop, parts of a control drawn inside it (a search field's input and icon), anything not hit-testable at that moment, and anything partly scrolled under a bar or footer. "Inside" = drawn within another tappable. Native menus and gestures without a JS handler aren't seen.`,
    '',
  ];
  let small = 0,
    tight = 0,
    total = 0;
  for (const e of all) {
    const bad = e.items.filter((it) => it.small || it.tight);
    total += e.items.length;
    small += e.items.filter((it) => it.small).length;
    tight += e.items.filter((it) => it.tight).length;
    lines.push(`## ${e.id} (${e.theme}) · ${e.items.length} tappables, ${bad.length} off`, '');
    if (!bad.length) {
      lines.push('All meet the rule.', '');
      continue;
    }
    lines.push('| Target | Kind | Drawn | Hit | Nearest | Drawn by | Inside |', '|---|---|---|---|---|---|---|');
    for (const it of bad) {
      const near = it.nearest ? `${it.nearest.gap} to ${it.nearest.to}` : '';
      const inside = it.nestedIn != null ? e.items[it.nestedIn]?.label || 'a tappable' : '';
      lines.push(
        `| ${(it.label || '?').replace(/\|/g, '/')} | ${kindOf(it)} | ${fmt(it.rect)} | ${it.small ? '**' + fmt(it.hit) + '**' : fmt(it.hit)} | ${it.tight ? '**' + near + '**' : near} | ${it.primitive ? it.primitive + ' (primitive)' : it.owner || '?'} | ${inside} |`,
      );
    }
    lines.push('');
  }
  lines.splice(
    4,
    0,
    `Totals: ${total} tappables over ${all.length} shots; ${small} under ${MIN_HIT}, ${tight} closer than ${MIN_GAP}.`,
    '',
  );
  fs.writeFileSync(path.join(out, 'touch.md'), lines.join('\n'));
  return { total, small, tight, shots: all.length };
}
