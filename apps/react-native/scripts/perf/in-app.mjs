// Installed into the app as globalThis.__perf by nav-bench.mjs. Serialised with toString(), so it must not close over
// anything in this module.

/**
 * Records every animation frame's timestamp, named marks (one per page switch) and, where React's DevTools hook is
 * present (development bundles), which components rendered in each commit and why: mount, a parent re-render (props,
 * or props that are shallow-equal: a memo would have skipped it), state (useState, useReducer or a store read through
 * useSyncExternalStore) or a context whose value changed. Renders are bucketed by the latest mark and by the nearest screen
 * in the navigation stack.
 */
export function perfHelpers() {
  const P = (globalThis.__perf = globalThis.__perf || {});
  P.frames = [];
  P.marks = [];
  P.renders = {};
  P.commits = [];
  P.recording = false;
  // Screens hand their acts over here as they mount (src/utils/perf-hooks.ts); install before they do.
  globalThis.__perfHooks = globalThis.__perfHooks || {};

  P.start = () => {
    P.frames = [];
    P.marks = [];
    P.renders = {};
    P.commits = [];
    P.recording = true;
    const tick = (t) => {
      P.frames.push(t);
      if (P.recording) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    return performance.now();
  };
  P.mark = (label) => {
    const t = performance.now();
    P.marks.push({ label, t });
    return t;
  };
  P.stop = () => {
    P.recording = false;
    return performance.now();
  };
  P.result = () => ({ frames: P.frames, marks: P.marks, renders: P.renders, commits: P.commits });

  // Renders ------------------------------------------------------------------------------------------------------------
  const hook = globalThis.__REACT_DEVTOOLS_GLOBAL_HOOK__;
  if (!hook || typeof hook.onCommitFiberRoot !== 'function') {
    P.canCountRenders = false;
    return 'installed (no render counts)';
  }
  P.canCountRenders = true;
  // Function, class, forwardRef and simple-memo fibers; memo wrappers (14) are counted through their inner fiber.
  const COMPONENT = { 0: 1, 1: 1, 11: 1, 15: 1 };
  const PERFORMED_WORK = 1;
  // What is mounted now: every fiber, host views, and named components such as each closed sheet.
  P.census = (names = [], countNodePins = false) => {
    const pins = countNodePins ? new Set() : null;
    const out = { fibers: 0, hosts: 0 };
    for (const name of names) out[name] = 0;
    for (const root of hook.getFiberRoots(1)) {
      const stack = [root.current];
      while (stack.length) {
        const f = stack.pop();
        out.fibers++;
        if (f.tag === 5) {
          out.hosts++;
          // Count the actual mounted list controls once, even when wrappers repeat their IDs.
          const id = f.memoizedProps?.testID;
          if (pins && typeof id === 'string' && id.startsWith('run-node-pin-')) pins.add(id);
        } else if (COMPONENT[f.tag]) {
          const name = nameOf(f);
          if (name in out && name !== 'fibers' && name !== 'hosts') out[name]++;
        }
        if (f.sibling) stack.push(f.sibling);
        if (f.child) stack.push(f.child);
      }
    }
    if (pins) out.nodePinButtons = pins.size;
    return out;
  };
  const nameOf = (f) => {
    const t = f.type;
    if (!t) return '?';
    return (
      t.displayName ||
      t.name ||
      (t.render && (t.render.displayName || t.render.name)) ||
      (t.type && (t.type.displayName || t.type.name)) ||
      'Anonymous'
    );
  };
  // Unnamed contexts are described by their value's shape: {key,key,key} or its type.
  const ctxName = (c, v) => {
    const n = c && (c.displayName || (c.Provider && c.Provider.displayName));
    if (n) return n;
    if (v && typeof v === 'object') return '{' + Object.keys(v).slice(0, 4).join(',') + '}';
    return typeof v;
  };
  const shallowEqual = (a, b) => {
    if (a === b) return true;
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
    const ka = Object.keys(a);
    if (ka.length !== Object.keys(b).length) return false;
    for (const k of ka) if (!Object.is(a[k], b[k])) return false;
    return true;
  };
  const changedProps = (a, b) => {
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return [];
    const out = [];
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)]))
      if (k !== 'children' && !Object.is(a[k], b[k])) out.push(k);
    return out;
  };
  const reasons = (f) => {
    const prev = f.alternate;
    if (!prev) return ['mount'];
    const out = [];
    // Contexts whose value differs from what this component read last time.
    const deps = f.dependencies && f.dependencies.firstContext;
    const prevDeps = prev.dependencies && prev.dependencies.firstContext;
    for (let a = deps, b = prevDeps; a; a = a.next, b = b && b.next) {
      if (b && a.context === b.context && !Object.is(a.memoizedValue, b.memoizedValue))
        out.push('context:' + ctxName(a.context, a.memoizedValue));
    }
    // useState / useReducer / useSyncExternalStore hooks whose state changed.
    if (f.tag !== 1) {
      for (let h = f.memoizedState, g = prev.memoizedState; h && g; h = h.next, g = g.next) {
        const q = h.queue;
        if (q && ('lastRenderedReducer' in q || 'getSnapshot' in q) && !Object.is(h.memoizedState, g.memoizedState)) {
          out.push('getSnapshot' in q ? 'store' : 'state');
          break;
        }
      }
    } else if (f.memoizedState !== prev.memoizedState) out.push('state');
    if (f.memoizedProps !== prev.memoizedProps) {
      if (shallowEqual(f.memoizedProps, prev.memoizedProps)) out.push('props(equal)');
      else out.push('props:' + changedProps(f.memoizedProps, prev.memoizedProps).slice(0, 4).join(','));
    }
    return out.length ? out : ['parent'];
  };
  // Attribute each fiber to its nearest route in the stack.
  const routeOf = (f, inherited) => {
    const p = f.memoizedProps;
    if (p && p.route && typeof p.route.name === 'string' && typeof p.route.key === 'string') return p.route.name;
    return inherited;
  };

  P.walk = (root) => {
    const bucket = P.marks.length ? P.marks[P.marks.length - 1].label : 'start';
    const B = (P.renders[bucket] = P.renders[bucket] || { commits: 0, components: {}, byRoute: {}, origins: {} });
    B.commits++;
    let rendered = 0;
    // [fiber, route, did the nearest component ancestor render in this commit]
    const stack = [[root.current, '-', false]];
    while (stack.length) {
      const [f, inheritedRoute, parentRendered] = stack.pop();
      const prev = f.alternate;
      const route = routeOf(f, inheritedRoute);
      const isComponent = !!COMPONENT[f.tag];
      const did = isComponent && (!prev || (f.flags & PERFORMED_WORK) === PERFORMED_WORK);
      if (did) {
        rendered++;
        const name = nameOf(f);
        const why = reasons(f);
        const c = (B.components[name] = B.components[name] || { n: 0, why: {}, routes: {} });
        c.n++;
        for (const r of why) c.why[r] = (c.why[r] || 0) + 1;
        c.routes[route] = (c.routes[route] || 0) + 1;
        B.byRoute[route] = (B.byRoute[route] || 0) + 1;
        // Where a cascade starts: a component that rendered although its parent component did not.
        if (!parentRendered) {
          const k = `${name} [${route}] ${why.join(' ')}`;
          B.origins[k] = (B.origins[k] || 0) + 1;
        }
      }
      const childParentRendered = isComponent ? did : parentRendered;
      // Untouched subtrees keep their children: skip them, as React DevTools does.
      if (f.child && (!prev || f.child !== prev.child)) stack.push([f.child, route, childParentRendered]);
      if (f.sibling) stack.push([f.sibling, inheritedRoute, parentRendered]);
    }
    P.commits.push({ bucket, t: performance.now(), rendered });
  };

  if (!hook.__perfWrapped) {
    const original = hook.onCommitFiberRoot;
    hook.onCommitFiberRoot = function (id, root, ...rest) {
      if (globalThis.__perf && globalThis.__perf.recording && globalThis.__perf.countRenders) {
        try {
          globalThis.__perf.walk(root);
        } catch (e) {
          globalThis.__perf.walkError = String(e);
        }
      }
      return original.call(this, id, root, ...rest);
    };
    hook.__perfWrapped = true;
  }
  return 'installed';
}
